import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Duplicate artists (server/heal/kinds/duplicates.ts): merged on evidence, sent for review otherwise, told apart
// when something says they differ. Each test runs in its own process with a fresh app database and an
// in-memory catalogue; nothing real is read or written.
const PRELUDE = `
  import assert from 'node:assert/strict';
  import { Database } from 'bun:sqlite';
  import { db, initDb } from './server/db.ts';
  import { runMigrations } from './server/migrations/runner.ts';
  import { COMPACT_FTS_SQL, COMPACT_INDEXES_SQL, COMPACT_TABLES_SQL } from './server/catalogCompactSchema.ts';
  import { mbidBlob } from './server/catalogWrite.ts';
  import { searchCatalog, readDiscoverArtist } from './server/catalogStore.ts';
  import { settleHealForTests, setHealCatalog, setOnlineSourcesForTests, setHealSetting, revertChange, createReport } from './server/heal/index.ts';
  import { healContext } from './server/heal/pipeline.ts';
  import { reviewList, mergeReviewed, dismissReviewed } from './server/heal/admin.ts';

  runMigrations(db);
  initDb();
  const cat = new Database(':memory:');
  cat.exec(COMPACT_TABLES_SQL + COMPACT_INDEXES_SQL + COMPACT_FTS_SQL);
  setHealCatalog(cat);
  setOnlineSourcesForTests({ deezer: async () => { throw new Error('no online lookups in duplicate tests'); } });
  setHealSetting('heal_catalog_writes', true);
  const ctx = healContext(db);
  db.query("INSERT INTO users (id, email, display_name, username, status) VALUES ('u1', 'a@test.local', 'Ann', 'ann', 'active')").run();
  let n = 0;
  const mb = () => mbidBlob('00000000-0000-4000-8000-' + String(++n).padStart(12, '0'));
  // Twins have to be made by hand: the writers would (rightly) find the existing artist instead
  const artist = (name, extra = {}) => {
    const cols = { name, ...extra };
    const id = Number(cat.query('INSERT INTO artists (' + Object.keys(cols).join(', ') + ') VALUES (' + Object.keys(cols).map(() => '?').join(', ') + ')').run(...Object.values(cols)).lastInsertRowid);
    cat.query('INSERT INTO fts_artists(rowid, name, aliases) VALUES (?, ?, ?)').run(id, name, '');
    return id;
  };
  // Same for releases: the writers would find the twin's copy of a shared title
  const album = (artistId, name, title, isrc) => {
    const id = Number(cat.query('INSERT INTO albums (artist, title, type, date) VALUES (?, ?, 0, 20200000)').run(artistId, title).lastInsertRowid);
    cat.query('INSERT INTO fts_albums(rowid, title, artist) VALUES (?, ?, ?)').run(id, title, name);
    if (isrc) {
      const credit = Number(cat.query('INSERT INTO credits (name, artist) VALUES (?, ?)').run(name, artistId).lastInsertRowid);
      const rec = Number(cat.query('INSERT INTO recordings (credit, title, album, isrc) VALUES (?, ?, ?, ?)').run(credit, title + ' song', id, isrc).lastInsertRowid);
      cat.query('INSERT INTO album_tracks (album, pos, recording) VALUES (?, 1, ?)').run(id, rec);
      cat.query('INSERT INTO fts_recordings(rowid, title, artist) VALUES (?, ?, ?)').run(rec, title + ' song', name);
    }
    return id;
  };
  const report = id => createReport('u1', { target: { type: 'artist', id: 'cat:' + id, name: cat.query('SELECT name FROM artists WHERE id = ?').get(id).name }, reason: 'duplicate' }, db);
  const notes = () => db.query("SELECT kind, data FROM notifications WHERE user_id = 'u1' ORDER BY rowid").all().map(r => ({ kind: r.kind, ...JSON.parse(r.data) }));
  const searchIds = q => searchCatalog(cat, q).artists.map(a => a.id);
  const albumsOf = id => cat.query('SELECT COUNT(*) AS n FROM albums WHERE artist = ?').get(id).n;
`;

const run = (name: string, body: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fmsort-dup-${name}-`));
  try {
    const res = Bun.spawnSync(['bun', '-e', `${PRELUDE}${body}`], {
      cwd: process.cwd(),
      env: { ...process.env, HEAL_DISABLED: '', HEAL_DRY_RUN: '', HEAL_CATALOG_WRITES: '', DISABLE_ART_JOBS: '', FMSORT_DB_PATH: path.join(dir, 'fmsort.db') },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(res.exitCode, 0, res.stderr.toString());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('duplicates: shared releases merge the twin, search shows one, the old id redirects, revert splits them again', () => {
  run(
    'merge',
    `
    const a = artist('Twin Name', { mbid: mb(), deezer_id: 50, fan_count: 900, album_count: 3 });
    const b = artist('twin name', { mbid: mb(), discogs_id: 777, socials_json: '[{"label":"x","url":"https://x.test/twin"}]' });
    for (const t of ['First', 'Second', 'Third']) album(a, 'Twin Name', t);
    for (const t of ['First', 'Second']) album(b, 'twin name', t, t === 'First' ? 'USAAA2000001' : undefined);
    assert.equal(searchIds('Twin Name').length, 2);

    const r = report(b);
    await settleHealForTests(db);
    const job = db.query("SELECT status, result FROM heal_jobs WHERE key = ?").get('duplicate:artist:' + b);
    assert.equal(job.status, 'fixed');
    // A kind without its own valueOf hands clients no value (not Object.prototype.valueOf's kind object)
    assert.equal(JSON.parse(job.result).value, undefined);
    // The better-known row (Deezer id, more releases) is kept, whichever one was reported
    assert.deepEqual(cat.query('SELECT from_id, to_id FROM artist_merges').all(), [{ from_id: b, to_id: a }]);
    assert.equal(albumsOf(b), 0);
    assert.equal(albumsOf(a), 5);
    assert.equal(cat.query('SELECT discogs_id FROM artists WHERE id = ?').get(a).discogs_id, 777);
    assert.ok(cat.query('SELECT 1 FROM artists WHERE id = ?').get(b), 'the merged row is kept, not deleted');
    // Search lists it once; its credits and releases are found under the kept artist
    assert.equal(searchIds('Twin Name').length, 1);
    assert.equal(cat.query("SELECT COUNT(*) AS n FROM credits WHERE artist = ?").get(b).n, 0);
    // A page or library row holding the old id still opens, on the kept artist
    const page = readDiscoverArtist(cat, 'cat:' + b);
    assert.equal(page.name, 'Twin Name');
    assert.equal(page.albums.length, 5);
    assert.equal(db.query('SELECT status FROM heal_reports WHERE id = ?').get(r.id).status, 'fixed');
    const n2 = notes();
    assert.equal(n2.at(-1).kind, 'heal_fixed');
    assert.match(n2.at(-1).said, /Merged 1 duplicate profile/);

    // Full undo from heal_log
    const logRow = db.query("SELECT id FROM heal_log WHERE op = 'merge-artist'").get();
    assert.match(revertChange(ctx, logRow.id, 'test'), /Split artist/);
    assert.equal(cat.query('SELECT COUNT(*) AS n FROM artist_merges').get().n, 0);
    assert.equal(albumsOf(b), 2);
    assert.equal(albumsOf(a), 3);
    assert.equal(cat.query('SELECT discogs_id FROM artists WHERE id = ?').get(a).discogs_id, null);
    assert.equal(cat.query('SELECT album_count FROM artists WHERE id = ?').get(a).album_count, 3);
    assert.equal(cat.query("SELECT COUNT(*) AS n FROM credits WHERE artist = ?").get(b).n, 1);
    assert.equal(searchIds('Twin Name').length, 2);
    // The search index followed both ways
    assert.equal(cat.query("SELECT COUNT(*) AS n FROM fts_albums WHERE fts_albums MATCH 'first'").get().n, 2);
  `
  );
});

test('duplicates: same name and Deezer id but two MusicBrainz entries and nothing shared goes to review; Merge and Not the same', () => {
  run(
    'review',
    `
    const a = artist('YTK', { mbid: mb(), deezer_id: 70, fan_count: 264, disambiguation: 'rapper' });
    const b = artist('ytk', { mbid: mb(), deezer_id: 70, fan_count: 264, origin: 'Japan' });
    for (const t of ['BEREA', 'TEEK']) album(a, 'YTK', t);
    const r = report(a);
    await settleHealForTests(db);
    assert.equal(db.query('SELECT status FROM heal_jobs WHERE key = ?').get('duplicate:artist:' + a).status, 'review');
    assert.equal(cat.query("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'artist_merges'").get().n, 0, 'nothing merged');
    assert.equal(db.query('SELECT status FROM heal_reports WHERE id = ?').get(r.id).status, 'review');
    assert.deepEqual(notes().map(x => x.kind), ['heal_queued', 'heal_review']);
    assert.match(notes().at(-1).said, /Sent for review/);

    const list = reviewList(db);
    assert.equal(list.length, 1);
    assert.equal(list[0].keep, a);
    assert.equal(list[0].evidence.sameDeezer, true);
    assert.equal(list[0].items.length, 2);

    // An administrator merges it: logged, revertible, the reporter is told
    assert.match(mergeReviewed(list[0].key, a, 'test', db), /Merged artist/);
    assert.equal(searchIds('YTK').length, 1);
    assert.equal(db.query('SELECT status FROM heal_reports WHERE id = ?').get(r.id).status, 'fixed');
    assert.equal(notes().at(-1).kind, 'heal_fixed');
    assert.equal(reviewList(db).length, 0);
    const logRow = db.query("SELECT id FROM heal_log WHERE op = 'merge-artist'").get();
    revertChange(ctx, logRow.id, 'test');
    // Split again (they still share a Deezer id, so search lists that id once either way)
    assert.equal(cat.query('SELECT COUNT(*) AS n FROM artist_merges').get().n, 0);
    assert.equal(reviewList(db).length, 1, 'an undone merge goes back on the review list');

    // Not the same: never suggested again, the reporter hears so
    const r2 = report(b);
    await settleHealForTests(db);
    assert.match(dismissReviewed(reviewList(db)[0].key, db), /not the same/);
    assert.equal(db.query('SELECT status FROM heal_reports WHERE id = ?').get(r2.id).status, 'none');
    assert.match(notes().at(-1).said, /different artists/);
    report(a);
    await settleHealForTests(db);
    assert.equal(db.query('SELECT status FROM heal_jobs WHERE key = ?').get('duplicate:artist:' + a).status, 'none');
    assert.equal(reviewList(db).length, 0);
  `
  );
});

test('duplicates: namesakes with their own Deezer ids and no shared releases are told apart, not merged', () => {
  run(
    'different',
    `
    const a = artist('Nirvana', { mbid: mb(), deezer_id: 80 });
    const b = artist('Nirvana', { mbid: mb(), deezer_id: 81, disambiguation: '60s band' });
    album(a, 'Nirvana', 'Nevermind');
    album(b, 'Nirvana', 'The Story of Simon Simopath');
    const r = report(a);
    await settleHealForTests(db);
    assert.equal(db.query('SELECT status FROM heal_jobs WHERE key = ?').get('duplicate:artist:' + a).status, 'none');
    assert.equal(db.query('SELECT status FROM heal_reports WHERE id = ?').get(r.id).status, 'none');
    assert.match(notes().at(-1).said, /different artists/);
    assert.equal(searchIds('Nirvana').length, 2);
    assert.equal(reviewList(db).length, 0);
  `
  );
});

test('duplicates: a row with no MusicBrainz id carrying the same Deezer id merges into the real one', () => {
  run(
    'hollow',
    `
    const a = artist('Hollow', { mbid: mb(), deezer_id: 90 });
    const b = artist('Hollow', { deezer_id: 90, picture: 'https://cdn.test/p.jpg' });
    album(a, 'Hollow', 'One');
    report(b);
    await settleHealForTests(db);
    assert.deepEqual(cat.query('SELECT from_id, to_id FROM artist_merges').all(), [{ from_id: b, to_id: a }]);
    assert.equal(cat.query('SELECT picture FROM artists WHERE id = ?').get(a).picture, 'https://cdn.test/p.jpg', 'missing picture carried over');
    assert.equal(searchIds('Hollow').length, 1);
  `
  );
});

test('reports: nothing missing is not called fixed, and the CLI can read the server’s hourly counters', () => {
  run(
    'honest',
    `
    // An artist that already has its Deezer link: "wrong details" finds nothing to change, and says so
    const a = artist('Linked', { mbid: mb(), deezer_id: 123 });
    const r = createReport('u1', { target: { type: 'artist', id: 'cat:' + a, name: 'Linked' }, reason: 'wrong-info' }, db);
    assert.equal(r.status, 'none');
    assert.equal(notes().at(-1).kind, 'heal_none');
    assert.match(notes().at(-1).said, /nothing looks missing or wrong/);
    // "Something else" has no automatic fix: kept for a person
    assert.equal(createReport('u1', { target: { type: 'artist', id: 'cat:' + a, name: 'Linked' }, reason: 'other' }, db).status, 'noted');

    const { take, LIMITS, usage } = await import('./server/heal/limits.ts');
    await take('jobs', LIMITS.jobs);
    const { getSetting } = await import('./server/db.ts');
    const saved = JSON.parse(getSetting('heal_usage'));
    assert.equal(saved.counters.jobs.used, 1);
    assert.equal(usage().jobs.used, 1);
  `
  );
});

test('search: two rows sharing a Deezer id are listed once, as the row that id opens', () => {
  run(
    'publicid',
    `
    const a = artist('Shared', { mbid: mb(), deezer_id: 555, disambiguation: 'rapper' });
    const b = artist('shared', { mbid: mb(), deezer_id: 555, fan_count: 9999 });
    album(a, 'Shared', 'Real Album');
    const res = searchCatalog(cat, 'Shared').artists;
    assert.equal(res.length, 1);
    assert.equal(res[0].name, 'Shared');
    assert.equal(readDiscoverArtist(cat, String(res[0].id)).name, 'Shared');
  `
  );
});
