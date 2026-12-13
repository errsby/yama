import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Database } from 'bun:sqlite';
import { runMigrations } from '../server/migrations/runner.ts';
import { COMPACT_FTS_SQL, COMPACT_INDEXES_SQL, COMPACT_TABLES_SQL } from '../server/catalogCompactSchema.ts';
import { mbidBlob } from '../server/catalogWrite.ts';
import { getCatalogDiscoverArtistDetails } from '../server/catalogDb.ts';
import { DEFAULT_USER_ID } from '../server/db.ts';
import { runDatabaseIntegrityCheckAndRepair } from '../server/dbIntegrity.ts';

function createTempDatabases() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fmsort-integrity-test-'));
  const libPath = path.join(dir, 'fmsort.db');
  const catPath = path.join(dir, 'catalog.db');
  const mediaDir = path.join(dir, 'user-media');
  fs.mkdirSync(mediaDir, { recursive: true });

  const libDb = new Database(libPath, { create: true });
  libDb.exec('PRAGMA journal_mode = WAL;');
  libDb.exec('PRAGMA foreign_keys = ON;');
  runMigrations(libDb, libPath);

  const catDb = new Database(catPath, { create: true });
  catDb.exec('PRAGMA journal_mode = WAL;');
  catDb.exec(COMPACT_TABLES_SQL + COMPACT_INDEXES_SQL + COMPACT_FTS_SQL);

  return {
    dir,
    libDb,
    catDb,
    mediaDir,
    cleanup: () => {
      try { libDb.close(); } catch {}
      try { catDb.close(); } catch {}
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('runDatabaseIntegrityCheckAndRepair detects and auto-repairs DB, FTS5, JSON, and media defects', async () => {
  const env = createTempDatabases();
  try {
    const { libDb, catDb, mediaDir } = env;

    // 1. Clean baseline run
    const cleanReport = await runDatabaseIntegrityCheckAndRepair({
      deep: true,
      libraryDb: libDb,
      catalogDb: catDb,
      mediaDir,
      skipSyncJobLog: true,
    });
    assert.equal(cleanReport.healthy, true);
    assert.equal(cleanReport.repairsApplied, 0);
    assert.equal(cleanReport.percent, 100);
    assert.equal(cleanReport.checks.length, 6);
    assert.ok(cleanReport.checks.every(c => c.status === 'ok'));

    // 2. Inject defects into fmsort.db, catalog.db, and mediaDir
    const firstSpace = libDb.query('SELECT id FROM spaces LIMIT 1').get() as { id: string };
    assert.ok(firstSpace?.id);

    libDb.exec('PRAGMA foreign_keys = OFF;');
    // Node with NULL user_id, dangling parent_id, and broken JSON review_tags
    libDb.prepare(
      `INSERT INTO nodes (id, space_id, parent_id, name, type, sort_order, user_id, review_tags)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`
    ).run('node-corrupt-1', firstSpace.id, 'missing-parent-id', 'Damaged Node', 'album', 1, '{bad-json');

    // Dangling track pointing to nonexistent node_id
    const orphanTrackRes = libDb.prepare(
      `INSERT INTO tracks (node_id, title, artist, album, sort_order, user_id)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run('nonexistent-node-id', 'Orphan Track', 'Unknown Artist', 'Orphan Album', 1, DEFAULT_USER_ID);
    const orphanTrackId = Number(orphanTrackRes.lastInsertRowid);

    // Dangling user_media row whose file does not exist on disk + pointing avatar_url
    libDb.prepare(`UPDATE users SET avatar_url = ? WHERE id = ?`).run('/api/media/user/missing-avatar.png', DEFAULT_USER_ID);
    libDb.prepare(
      `INSERT INTO user_media (id, user_id, kind, filename, mime_type, size_bytes, sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run('media-missing-1', DEFAULT_USER_ID, 'avatar', 'missing-avatar.png', 'image/png', 123, 'deadbeef');
    libDb.exec('PRAGMA foreign_keys = ON;');

    // Orphan file on disk inside mediaDir with no DB row
    fs.writeFileSync(path.join(mediaDir, 'orphan-leftover.png'), Buffer.from([1, 2, 3, 4]));

    // Catalog defects: an artist written without its search entry, invalid JSON, and a blank artist stub
    catDb.prepare('INSERT INTO artists (id, name, sort_name, styles_json) VALUES (?, ?, ?, ?)').run(1, 'Boards of Canada', 'Boards of Canada', '[not-valid-json');
    catDb.prepare('INSERT INTO artists (id, name, styles_json) VALUES (?, ?, ?)').run(2, '   ', '[]');

    // Confirm search is out of sync before repair
    const preFts = catDb.query("SELECT rowid FROM fts_artists WHERE fts_artists MATCH 'Boards'").all();
    assert.equal(preFts.length, 0);

    // 3. Run Integrity Verification & Self-Repair
    const repairedReport = await runDatabaseIntegrityCheckAndRepair({
      deep: true,
      libraryDb: libDb,
      catalogDb: catDb,
      mediaDir,
      skipSyncJobLog: true,
    });

    assert.equal(repairedReport.healthy, true);
    assert.equal(repairedReport.running, false);
    assert.equal(repairedReport.percent, 100);
    assert.ok(repairedReport.repairsApplied >= 6, `Expected >=6 repairs, got ${repairedReport.repairsApplied}`);

    const byId = Object.fromEntries(repairedReport.checks.map(c => [c.id, c]));
    assert.equal(byId.relational_orphans?.status, 'repaired');
    assert.equal(byId.json_and_stubs?.status, 'repaired');
    assert.equal(byId.fts5_parity?.status, 'repaired');
    assert.equal(byId.user_media?.status, 'repaired');

    // Verify repaired DB & filesystem state
    const fixedNode = libDb.query('SELECT user_id, parent_id, review_tags FROM nodes WHERE id = ?').get('node-corrupt-1') as any;
    assert.equal(fixedNode.user_id, DEFAULT_USER_ID);
    assert.equal(fixedNode.parent_id, null);
    assert.equal(fixedNode.review_tags, '[]');

    const remainingOrphanTrack = libDb.query('SELECT id FROM tracks WHERE id = ?').get(orphanTrackId);
    assert.equal(remainingOrphanTrack, null);

    const adminUser = libDb.query('SELECT avatar_url FROM users WHERE id = ?').get(DEFAULT_USER_ID) as any;
    assert.equal(adminUser.avatar_url, '');
    assert.equal(fs.existsSync(path.join(mediaDir, 'orphan-leftover.png')), false);

    const blankArtist = catDb.query('SELECT id FROM artists WHERE id = ?').get(2);
    assert.equal(blankArtist, null);
    const fixedArtist = catDb.query('SELECT styles_json FROM artists WHERE id = ?').get(1) as any;
    assert.equal(fixedArtist.styles_json, null);

    const postFtsMatches = catDb.query("SELECT rowid FROM fts_artists WHERE fts_artists MATCH 'Boards'").all();
    assert.equal(postFtsMatches.length, 1);

    // 4. Subsequent verification run must report clean with 0 repairs
    const secondPass = await runDatabaseIntegrityCheckAndRepair({
      deep: true,
      libraryDb: libDb,
      catalogDb: catDb,
      mediaDir,
      skipSyncJobLog: true,
    });
    assert.equal(secondPass.healthy, true);
    assert.equal(secondPass.repairsApplied, 0);
    assert.ok(secondPass.checks.every(c => c.status === 'ok'));
  } finally {
    env.cleanup();
  }
});

test('getCatalogDiscoverArtistDetails isolates canonical artist discography from homonym and fake-release buckets', () => {
  const env = createTempDatabases();
  try {
    const { catDb } = env;
    const uuid = (n: number) => mbidBlob(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`);
    const artist = catDb.prepare('INSERT INTO artists (id, mbid, name, sort_name, disambiguation, bio, album_count, wikipedia_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    artist.run(1, uuid(1), 'Boards of Canada', 'boards of canada', 'Scottish electronic duo', 'Scottish electronic music duo formed in 1986.', 2, 'https://en.wikipedia.org/wiki/Boards_of_Canada');
    artist.run(2, uuid(2), 'Boards of Canada', 'boards of canada', 'for fake releases and mistagged recordings', null, 0, null);
    // type: index into RECORD_TYPES (0 album, 5 broadcast); cover '' = none
    const album = catDb.prepare('INSERT INTO albums (id, mbid, artist, title, date, type, track_count, cover) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    album.run(1, uuid(11), 1, 'Music Has the Right to Children', 19980000, 0, 18, null);
    album.run(2, null, 1, 'The Campfire Headphase', 20050000, 0, 15, '');
    album.run(3, uuid(13), 2, 'Closes, Volume 1 (Fake Upload)', 19920000, 0, 0, null);
    album.run(4, uuid(14), 1, '1999 Radio Broadcast', 19990000, 5, 0, null);
    catDb.exec("INSERT INTO fts_artists(fts_artists) VALUES('rebuild'); INSERT INTO fts_albums(fts_albums) VALUES('rebuild');");

    const details = getCatalogDiscoverArtistDetails('Boards of Canada', catDb);
    assert.ok(details);
    const titles = details.albums.map(a => a.title);
    assert.ok(titles.includes('Music Has the Right to Children'));
    assert.ok(titles.includes('The Campfire Headphase'));
    assert.equal(titles.includes('Closes, Volume 1 (Fake Upload)'), false);
    assert.equal(titles.includes('1999 Radio Broadcast'), false);
  } finally {
    env.cleanup();
  }
});
