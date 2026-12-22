import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Smart healing (server/heal/): each test runs in its own process with a fresh app database, an in-memory
// catalogue and a fake Deezer, so nothing real is read or written.
const PRELUDE = `
  import assert from 'node:assert/strict';
  import { Database } from 'bun:sqlite';
  import { db, initDb } from './server/db.ts';
  import { runMigrations } from './server/migrations/runner.ts';
  import { COMPACT_FTS_SQL, COMPACT_INDEXES_SQL, COMPACT_TABLES_SQL } from './server/catalogCompactSchema.ts';
  import { upsertAlbum, upsertArtist, upsertTrack } from './server/catalogWrite.ts';
  import { requestHeal, settleHealForTests, setHealCatalog, setOnlineSourcesForTests, requeue, healStats, needKey, setHealSetting, revertChange, createReport, kickWorker } from './server/heal/index.ts';
  import { healContext } from './server/heal/pipeline.ts';
  import { kindById } from './server/heal/kinds/index.ts';

  runMigrations(db);
  initDb();
  const cat = new Database(':memory:');
  cat.exec(COMPACT_TABLES_SQL + COMPACT_INDEXES_SQL + COMPACT_FTS_SQL);
  setHealCatalog(cat);
  const asked = [];
  let deezer = {};
  setOnlineSourcesForTests({ deezer: async p => { asked.push(p); const v = deezer[p]; return typeof v === 'function' ? v() : v ?? null; } });
  const ctx = healContext(db);
  const jobs = () => db.query('SELECT key, status, priority, trigger FROM heal_jobs ORDER BY key').all();
  const log = () => db.query('SELECT * FROM heal_log ORDER BY id').all();
  const trackCount = id => cat.query('SELECT COUNT(*) AS n FROM album_tracks WHERE album = ?').get(id).n;

  // A release in the catalogue without its tracks, and Deezer's copy of it
  const burial = upsertArtist(cat, { name: 'Burial' }).row;
  const untrue = upsertAlbum(cat, { title: 'Untrue', artistId: burial.id, artistName: 'Burial', year: 2007 }).row;
  deezer['/search/album?q=' + encodeURIComponent('Burial Untrue') + '&limit=10'] = { data: [{ id: 900, title: 'Untrue', artist: { name: 'Burial' }, record_type: 'album' }] };
  deezer['/album/900'] = { id: 900, title: 'Untrue', record_type: 'album', artist: { name: 'Burial' }, nb_tracks: 3, tracks: { data: [
    { id: 1, title: 'Untitled', duration: 45, track_position: 1, artist: { name: 'Burial' } },
    { id: 2, title: 'Archangel', duration: 239, track_position: 2, artist: { name: 'Burial' } },
    { id: 3, title: 'Near Dark', duration: 236, track_position: 3, artist: { name: 'Burial' } },
  ] } };
`;

const run = (name: string, body: string, env: Record<string, string> = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `fmsort-heal-${name}-`));
  try {
    const res = Bun.spawnSync(['bun', '-e', `${PRELUDE}${body}`], {
      cwd: process.cwd(),
      env: { ...process.env, HEAL_DISABLED: '', HEAL_DRY_RUN: '', HEAL_CATALOG_WRITES: '', DISABLE_ART_JOBS: '', ...env, FMSORT_DB_PATH: path.join(dir, 'fmsort.db') },
      stdout: 'pipe',
      stderr: 'pipe',
    });
    assert.equal(res.exitCode, 0, res.stderr.toString());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

test('pipeline: one job per gap, reports go first, the fix is written and logged', () => {
  run(
    'pipeline',
    `
    setHealSetting('heal_catalog_writes', true);
    const need = { kind: 'tracklist', album: 'cat:' + untrue.id };
    // Shown on two pages at once, and by the server's own view check: one job
    assert.deepEqual(requestHeal([need, need], 'render').map(a => a.status), ['pending', 'pending']);
    requestHeal([{ kind: 'tracklist', albumId: untrue.id }], 'scan');
    assert.equal(jobs().length, 1);
    assert.equal(jobs()[0].priority, 1);
    // A report moves the same job to the front
    requestHeal([need], 'report');
    assert.deepEqual(jobs().map(j => [j.priority, j.trigger]), [[0, 'report']]);
    await settleHealForTests(db);
    assert.equal(trackCount(untrue.id), 3);
    assert.equal(cat.query('SELECT deezer_id FROM albums WHERE id = ?').get(untrue.id).deezer_id, 900);
    assert.equal(jobs()[0].status, 'fixed');
    const rows = log();
    assert.deepEqual(rows.map(r => r.op + ':' + (r.op === 'set' ? r.field : '')).sort(), ['add-track:', 'add-track:', 'add-track:', 'set:deezer_id', 'set:track_count']);
    assert.ok(rows.every(r => r.source === 'deezer' && r.trigger === 'report' && r.target_db === 'catalog' && r.confidence >= 0.8 && !r.dry_run));
    // Asked again: complete now, nothing new queued, Deezer not asked again
    const before = asked.length;
    assert.equal(requestHeal([need], 'render')[0].status, 'fixed');
    await settleHealForTests(db);
    assert.equal(asked.length, before);
    // The catalogue's search index stayed in step (writes go through catalogWrite)
    assert.ok(cat.query("SELECT rowid FROM fts_recordings WHERE fts_recordings MATCH '\\"archangel\\"'").all().length === 1);
  `
  );
});

test('catalogue writes off: jobs are held, then run once writes are allowed; dry run writes nothing', () => {
  run(
    'held',
    `
    const need = { kind: 'tracklist', albumId: untrue.id };
    requestHeal([need], 'render');
    await settleHealForTests(db);
    assert.equal(jobs()[0].status, 'held');
    assert.equal(asked.length, 0); // nothing asked online for a fix that could not be written
    assert.equal(requestHeal([need], 'render')[0].status, 'held');

    // Dry run: resolved and logged as it would be, nothing changed
    setHealSetting('heal_dry_run', true);
    requeue(['held'], db);
    await settleHealForTests(db);
    assert.equal(jobs()[0].status, 'dry');
    assert.equal(trackCount(untrue.id), 0);
    assert.ok(log().length === 5 && log().every(r => r.dry_run === 1));

    setHealSetting('heal_dry_run', false);
    setHealSetting('heal_catalog_writes', true);
    requeue(['dry', 'held'], db);
    await settleHealForTests(db);
    assert.equal(jobs()[0].status, 'fixed');
    assert.equal(trackCount(untrue.id), 3);
  `
  );
});

test('kill switch: nothing is queued or asked', () => {
  run(
    'off',
    `
    assert.equal(requestHeal([{ kind: 'tracklist', albumId: untrue.id }], 'render')[0].status, 'none');
    assert.equal(jobs().length, 0);
    assert.equal(asked.length, 0);
  `,
    { HEAL_DISABLED: 'true' }
  );
});

test('revert: a fix is undone from its log entry, but not over a later change', () => {
  run(
    'revert',
    `
    setHealSetting('heal_catalog_writes', true);
    deezer['/search/artist?q=Burial&limit=10'] = { data: [{ id: 77, name: 'Burial', nb_fan: 5000, picture_xl: 'https://img/b.jpg' }] };
    requestHeal([{ kind: 'links', entity: 'artist', rowId: burial.id }], 'render');
    await settleHealForTests(db);
    assert.equal(cat.query('SELECT deezer_id FROM artists WHERE id = ?').get(burial.id).deezer_id, 77);
    const entry = log().find(r => r.field === 'deezer_id');
    revertChange(ctx, entry.id, 'test');
    assert.equal(cat.query('SELECT deezer_id FROM artists WHERE id = ?').get(burial.id).deezer_id, null);
    assert.ok(log().find(r => r.id === entry.id).reverted_at);
    // A reverted fix is not made again by the next view
    assert.equal(requestHeal([{ kind: 'links', entity: 'artist', rowId: burial.id }], 'render')[0].status, 'none');

    // The tracks of a tracklist fix are removed again; a value changed since is left alone
    requestHeal([{ kind: 'tracklist', albumId: untrue.id }], 'render');
    await settleHealForTests(db);
    const added = log().filter(r => r.op === 'add-track');
    for (const r of added) revertChange(ctx, r.id, 'test');
    assert.equal(trackCount(untrue.id), 0);
    const idSet = log().find(r => r.op === 'set' && r.target_table === 'albums' && !r.reverted_at);
    cat.query('UPDATE albums SET deezer_id = 901 WHERE id = ?').run(untrue.id);
    assert.throws(() => revertChange(ctx, idSet.id, 'test'), /changed since/);
  `
  );
});

test('validators turn down doubtful answers', () => {
  run(
    'validate',
    `
    const tl = kindById.get('tracklist');
    const need = { kind: 'tracklist', albumId: untrue.id };
    const ok = { source: 'deezer', confidence: 0.85, data: { tracks: [{ title: 'A' }] } };
    assert.equal(tl.validate(need, ok, ctx).ok, true);
    assert.equal(tl.validate(need, { ...ok, data: { tracks: [] } }, ctx).ok, false);
    assert.equal(tl.validate(need, { ...ok, data: { tracks: [{ title: '' }] } }, ctx).ok, false);
    assert.equal(tl.validate(need, { ...ok, confidence: 0.6 }, ctx).ok, false);
    assert.equal(tl.validate(need, { ...ok, data: { tracks: Array.from({ length: 301 }, () => ({ title: 'x' })) } }, ctx).ok, false);

    const rt = kindById.get('release-type');
    cat.query('UPDATE albums SET deezer_id = 900 WHERE id = ?').run(untrue.id);
    const rtNeed = { kind: 'release-type', albumId: untrue.id };
    assert.equal(rt.validate(rtNeed, { source: 'deezer', confidence: 0.9, data: { type: 'ep', title: 'Untrue' } }, ctx).ok, true);
    assert.equal(rt.validate(rtNeed, { source: 'deezer', confidence: 0.9, data: { type: 'ep', title: 'Kindred' } }, ctx).ok, false);
    assert.equal(rt.validate(rtNeed, { source: 'deezer', confidence: 0.9, data: { type: 'album', title: 'Untrue' } }, ctx).ok, false);

    const art = kindById.get('art');
    const artNeed = art.normalize({ kind: 'art', target: 'artist', artist: 'Burial', broken: 'https://dead/x.jpg' }, ctx);
    assert.equal(art.validate(artNeed, { source: 'deezer', confidence: 0.9, data: { url: 'https://img/ok.jpg' } }, ctx).ok, true);
    assert.equal(art.validate(artNeed, { source: 'deezer', confidence: 0.9, data: { url: 'https://dead/x.jpg' } }, ctx).ok, false);
    assert.equal(art.validate(artNeed, { source: 'deezer', confidence: 0.9, data: { url: 'javascript:alert(1)' } }, ctx).ok, false);

    const details = kindById.get('details');
    const dNeed = details.normalize({ kind: 'details', artist: 'Burial', title: 'Archangel' }, ctx);
    assert.equal(details.validate(dNeed, { source: 'deezer', confidence: 0.9, data: { len: 239, y: 2007, isrc: 'GBCFB0700011' } }, ctx).ok, true);
    assert.equal(details.validate(dNeed, { source: 'deezer', confidence: 0.9, data: { len: 99999, y: 3020, isrc: 'nope' } }, ctx).ok, false);

    const links = kindById.get('links');
    const lNeed = { kind: 'links', entity: 'artist', id: burial.id };
    assert.equal(links.validate(lNeed, { source: 'deezer', confidence: 0.9, data: { deezer_id: 5, name: 'Burial' } }, ctx).ok, true);
    assert.equal(links.validate(lNeed, { source: 'deezer', confidence: 0.9, data: { deezer_id: 5, name: 'Burial Hex' } }, ctx).ok, false);
  `
  );
});

test('same-name artists: each gets the Deezer artist whose releases it shares, ranked by popularity', () => {
  run(
    'namesakes',
    `
    setHealSetting('heal_catalog_writes', true);
    // Two catalogue artists called Nirvana: the 60s band and the 90s one
    // (as the MusicBrainz import has them: upsertArtist would merge same-name artists)
    const namesake = (name, disambiguation) => cat.query('SELECT * FROM artists WHERE id = ?').get(cat.query('INSERT INTO artists (name, disambiguation) VALUES (?, ?)').run(name, disambiguation).lastInsertRowid);
    const sixties = namesake('Nirvana', '60s band');
    const nineties = namesake('Nirvana', '90s band');
    for (const t of ['The Story of Simon Simopath', 'All of Us']) upsertAlbum(cat, { title: t, artistId: sixties.id, artistName: 'Nirvana' });
    for (const t of ['Bleach', 'Nevermind', 'In Utero']) upsertAlbum(cat, { title: t, artistId: nineties.id, artistName: 'Nirvana' });
    deezer['/search/artist?q=Nirvana&limit=10'] = { data: [
      { id: 415, name: 'Nirvana', nb_fan: 9000000 },
      { id: 1600, name: 'Nirvana', nb_fan: 3000 },
      { id: 1, name: 'Nirvana Tribute', nb_fan: 10 },
    ] };
    deezer['/artist/415/albums?limit=100'] = { data: [{ title: 'Nevermind' }, { title: 'In Utero' }, { title: 'Bleach (Deluxe Edition)' }] };
    deezer['/artist/1600/albums?limit=100'] = { data: [{ title: 'All of Us' }, { title: 'The Story of Simon Simopath' }] };

    // The 60s band's page is shown: both get linked, each to its own
    requestHeal([{ kind: 'namesakes', artist: 'cat:' + sixties.id }], 'render');
    await settleHealForTests(db);
    const row = id => cat.query('SELECT deezer_id, fan_count FROM artists WHERE id = ?').get(id);
    assert.deepEqual(row(nineties.id), { deezer_id: 415, fan_count: 9000000 });
    assert.deepEqual(row(sixties.id), { deezer_id: 1600, fan_count: 3000 });

    // Releases for one of them use that link, not the more famous namesake
    deezer['/artist/1600'] = { id: 1600, name: 'Nirvana', nb_fan: 3000 };
    deezer['/artist/1600/albums?limit=100'] = { data: [{ id: 50, title: 'Local Anaesthetic', record_type: 'album', release_date: '1971-01-01' }] };
    requestHeal([{ kind: 'releases', artistId: sixties.id }], 'render');
    await settleHealForTests(db);
    const titles = cat.query('SELECT title FROM albums WHERE artist = ? ORDER BY title').all(sixties.id).map(r => r.title);
    assert.ok(titles.includes('Local Anaesthetic'));
    assert.equal(cat.query("SELECT COUNT(*) AS n FROM albums WHERE artist = ? AND title = 'Local Anaesthetic'").get(nineties.id).n, 0);

    // No clear match: nobody is linked
    const a = namesake('Pendulum', 'one');
    namesake('Pendulum', 'two');
    deezer['/search/artist?q=Pendulum&limit=10'] = { data: [{ id: 8, name: 'Pendulum', nb_fan: 100 }, { id: 9, name: 'Pendulum', nb_fan: 90 }] };
    requestHeal([{ kind: 'namesakes', name: 'Pendulum' }], 'render');
    await settleHealForTests(db);
    assert.equal(row(a.id).deezer_id, null);
  `
  );
});

test('new and charting releases come in on a schedule, credited to the right artist', () => {
  run(
    'feeds',
    `
    setHealSetting('heal_catalog_writes', true);
    deezer['/chart/0/albums?limit=100'] = { data: [
      { id: 901, title: 'Antidawn', record_type: 'ep', release_date: '2022-01-06', artist: { id: 77, name: 'Burial' } },
      { id: 900, title: 'Untrue', record_type: 'album', artist: { id: 77, name: 'Burial' } },
      { id: 902, title: 'Brand New', record_type: 'album', artist: { id: 5, name: 'Someone New' } },
    ] };
    deezer['/editorial/0/releases?limit=100'] = { data: [] };
    const kind = kindById.get('new-releases');
    requestHeal(kind.scan(ctx, 20), 'scan');
    await settleHealForTests(db);
    const antidawn = cat.query("SELECT artist, type FROM albums WHERE title = 'Antidawn'").get();
    assert.equal(antidawn.artist, burial.id);
    assert.equal(cat.query("SELECT COUNT(*) AS n FROM albums WHERE title = 'Untrue'").get().n, 1); // already there
    assert.equal(cat.query("SELECT artist, credit FROM albums WHERE title = 'Brand New'").get().credit, 'Someone New');
    assert.equal(cat.query("SELECT COUNT(*) AS n FROM artists WHERE name = 'Someone New'").get().n, 0); // no artist guessed
    // Read again only when the schedule says so
    const before = asked.length;
    requestHeal(kind.scan(ctx, 20), 'scan');
    await settleHealForTests(db);
    assert.equal(asked.length, before);
  `
  );
});

test('rate limits: jobs are spaced, the hourly budget holds, a Deezer refusal backs off', () => {
  run(
    'limits',
    `
    const limits = await import('./server/heal/limits.ts');
    let now = 1_000_000;
    const slept = [];
    limits.setClockForTests(() => now, async ms => { slept.push(ms); now += ms; });
    limits.setSpacingForTests(true);
    const budget = { perHour: 3, gapMs: 1000 };
    await limits.take('t', budget);
    await limits.take('t', budget);
    assert.deepEqual(slept, [1000]);
    await limits.take('t', budget);
    await assert.rejects(limits.take('t', budget), e => e instanceof limits.BudgetExhausted && e.retryInMs > 0);
    now += 3_600_000;
    await limits.take('t', budget); // a new hour

    // A refused request stops all Deezer use for a while, and the job is retried later, not failed
    const realFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response('{}', { status: 429 }); };
    await assert.rejects(limits.deezerGet('/search/artist?q=x'), e => e instanceof limits.BudgetExhausted);
    await assert.rejects(limits.deezerGet('/search/artist?q=y'), e => e instanceof limits.BudgetExhausted);
    assert.equal(calls, 1);
    globalThis.fetch = realFetch;

    // In the pipeline, a refusal reschedules the job without spending one of its tries
    limits.setClockForTests(null);
    setHealSetting('heal_catalog_writes', true);
    setOnlineSourcesForTests({ deezer: async () => { throw new limits.BudgetExhausted('source:deezer', 60_000); } });
    requestHeal([{ kind: 'tracklist', albumId: untrue.id }], 'render');
    await settleHealForTests(db);
    const job = db.query('SELECT status, tries, next_try_at > datetime("now") AS later FROM heal_jobs').get();
    assert.deepEqual(job, { status: 'queued', tries: 0, later: 1 });
  `
  );
});

test('reports: queued at the top, and the reporter is told how it went', () => {
  run(
    'reports',
    `
    setHealSetting('heal_catalog_writes', true);
    db.query("INSERT INTO users (id, email, display_name, username, status) VALUES ('u1', 'a@test.local', 'Ann', 'ann', 'active')").run();
    const r = createReport('u1', { target: { type: 'album', id: 'cat:' + untrue.id, name: 'Untrue', artist: 'Burial' }, reason: 'missing-tracks', details: 'all of them' }, db);
    assert.equal(r.status, 'queued');
    assert.equal(jobs()[0].priority, 0);
    await settleHealForTests(db);
    const notes = db.query("SELECT kind, data FROM notifications WHERE user_id = 'u1' ORDER BY rowid").all();
    assert.deepEqual(notes.map(n => n.kind), ['heal_queued', 'heal_fixed']);
    assert.equal(JSON.parse(notes[1].data).label, 'Untrue by Burial');
    assert.equal(db.query('SELECT status FROM heal_reports WHERE id = ?').get(r.id).status, 'fixed');
    assert.throws(() => createReport('u1', { target: { type: 'album', name: 'X' }, reason: 'nope' }, db), /Pick what is wrong/);
  `
  );
});

test('art: a stored cover that stopped loading is swapped for everyone, in every tree the server sends', () => {
  run(
    'art-broken',
    `
    const { createNode, createTrack, getFullTree } = await import('./server/db.ts');
    const { fillTreeHealed } = await import('./server/heal/fill.ts');
    deezer['/search/album?q=' + encodeURIComponent('Burial Untrue') + '&limit=10'] = { data: [{ id: 900, title: 'Untrue', artist: { name: 'Burial' }, cover_xl: 'https://cdn-images.dzcdn.net/images/cover/abc123/1000x1000.jpg' }] };
    const dead = 'https://old.example/untrue.jpg';
    const fresh = 'https://cdn-images.dzcdn.net/images/cover/abc123/1000x1000.jpg';
    const need = { kind: 'art', target: 'album', artist: 'Burial', album: 'Untrue' };

    // One browser sees the stored cover fail: a job finds the art and records the swap
    assert.equal(requestHeal([{ ...need, broken: dead }], 'render')[0].status, 'pending');
    await settleHealForTests(db);
    assert.deepEqual(requestHeal([{ ...need, broken: dead }], 'render')[0], { status: 'fixed', value: fresh });

    // Any library still holding the dead address gets the fix in its tree (no browser has to fail first)
    const album = createNode({ parent_id: null, type: 'Album', name: 'Untrue' });
    createTrack({ node_id: album.id, t: 'Archangel', a: 'Burial', al: 'Untrue', cover_url: dead });
    db.prepare('UPDATE nodes SET cover_url = ? WHERE id = ?').run(dead, album.id);
    const tree = fillTreeHealed(getFullTree());
    const node = tree.find(n => n.id === album.id);
    assert.equal(node.cover_url, fresh);
    assert.equal(node.tracks[0].cover_url, fresh);
    // Another item with the same dead address is left alone: swaps are per item
    const other = createNode({ parent_id: null, type: 'Album', name: 'Kindred' });
    createTrack({ node_id: other.id, t: 'Loner', a: 'Burial', al: 'Kindred', cover_url: dead });
    assert.equal(fillTreeHealed(getFullTree()).find(n => n.id === other.id).tracks[0].cover_url, dead);

    // A different broken picture of the same album: found art is reused, no new online lookup
    const before = asked.length;
    assert.equal(requestHeal([{ ...need, broken: 'https://older.example/u.jpg' }], 'render')[0].status, 'pending');
    await settleHealForTests(db);
    assert.equal(asked.length, before);
    assert.equal(requestHeal([{ ...need, broken: 'https://older.example/u.jpg' }], 'render')[0].value, fresh);
    // A plain ask (nothing broken) is answered at once
    assert.deepEqual(requestHeal([need], 'render')[0], { status: 'fixed', value: fresh });
    // Not an image address: answered, never queued over and over
    requestHeal([{ ...need, broken: 'blob:abc' }], 'render');
    assert.equal(requestHeal([{ ...need, broken: 'blob:abc' }], 'render')[0].status, 'fixed');
  `
  );
});
