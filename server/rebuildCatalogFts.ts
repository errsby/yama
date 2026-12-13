/**
 * Rebuilds the album and recording search indexes of a live catalog with the current artist text
 * (catalogCompactSchema.ts: ALBUM_FTS_ARTIST, RECORDING_FTS_ARTIST), without taking search down.
 *
 *   bun run server/rebuildCatalogFts.ts build [db]    builds fts_*_v2 beside the live index, in short transactions
 *   bun run server/rebuildCatalogFts.ts swap [db]     with the server stopped: catch up, then put v2 in place
 *   bun run server/rebuildCatalogFts.ts drop-old [db] after checking: drops the previous index
 *   bun run server/rebuildCatalogFts.ts rollback [db] before drop-old only: puts the previous index back (then restore the old code)
 *
 * While v2 is built, other connections keep writing through the old code, which maintains only the live index.
 * Triggers note every row already in v2 whose text a write changes, with the text v2 holds for it, so the swap
 * can move exactly those entries. The swap runs in one transaction; the live index is renamed *_old, not dropped.
 */
import { Database } from 'bun:sqlite';
import { ALBUM_FTS_ARTIST, ALBUM_FTS_FROM, FTS_ALBUMS_SRC_SELECT, FTS_RECORDINGS_SRC_SELECT, ftsOptions, RECORDING_FTS_ARTIST, RECORDING_FTS_FROM } from './catalogCompactSchema';

const [cmd = '', path = 'data/catalog.db'] = process.argv.slice(2);
const db = new Database(path);
db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_size_limit = 67108864; PRAGMA cache_size = -262144; PRAGMA mmap_size = 8589934592;');

const KINDS = {
  albums: {
    fts: 'fts_albums',
    select: (where: string) => `SELECT al.id AS id, al.title AS title, ${ALBUM_FTS_ARTIST} AS artist FROM ${ALBUM_FTS_FROM} WHERE ${where}`,
    idCol: 'al.id',
    base: 'albums',
  },
  recordings: {
    fts: 'fts_recordings',
    select: (where: string) => `SELECT r.id AS id, r.title AS title, ${RECORDING_FTS_ARTIST} AS artist FROM ${RECORDING_FTS_FROM} WHERE ${where}`,
    idCol: 'r.id',
    base: 'recordings',
  },
} as const;
type Kind = keyof typeof KINDS;

const upto = (k: Kind) => `(SELECT upto FROM fts_v2_state WHERE k = '${k}')`;
/** Notes rows already in v2 with the text v2 holds for them (the first note wins: it is what v2 has). */
const note = (k: Kind, where: string) =>
  `INSERT OR IGNORE INTO fts_v2_dirty (kind, id, title, artist) ${KINDS[k].select(`${where} AND ${KINDS[k].idCol} <= ${upto(k)}`)
    .replace('SELECT al.id AS id', `SELECT '${k}', al.id`)
    .replace('SELECT r.id AS id', `SELECT '${k}', r.id`)};`;

const ALBUM_RECS = (album: string) => `r.id IN (SELECT recording FROM album_tracks WHERE album = ${album}) AND r.album = ${album}`;

const TRIGGERS: Array<[string, string]> = [
  ['fts_v2_albums_upd', `BEFORE UPDATE OF title, credit, artist ON albums BEGIN ${note('albums', 'al.id = OLD.id')} ${note('recordings', ALBUM_RECS('OLD.id'))} END`],
  ['fts_v2_albums_del', `BEFORE DELETE ON albums BEGIN ${note('albums', 'al.id = OLD.id')} ${note('recordings', ALBUM_RECS('OLD.id'))} END`],
  ['fts_v2_albums_ins', `AFTER INSERT ON albums WHEN NEW.id <= ${upto('albums')} BEGIN INSERT OR IGNORE INTO fts_v2_dirty (kind, id) VALUES ('albums', NEW.id); END`],
  ['fts_v2_recs_upd', `BEFORE UPDATE OF title, credit, album ON recordings BEGIN ${note('recordings', 'r.id = OLD.id')} END`],
  ['fts_v2_recs_del', `BEFORE DELETE ON recordings BEGIN ${note('recordings', 'r.id = OLD.id')} END`],
  ['fts_v2_recs_ins', `AFTER INSERT ON recordings WHEN NEW.id <= ${upto('recordings')} BEGIN INSERT OR IGNORE INTO fts_v2_dirty (kind, id) VALUES ('recordings', NEW.id); END`],
  ['fts_v2_credits_upd', `BEFORE UPDATE OF name, artist ON credits BEGIN ${note('recordings', 'r.credit = OLD.id')} END`],
  ['fts_v2_credits_del', `BEFORE DELETE ON credits BEGIN ${note('recordings', 'r.credit = OLD.id')} END`],
  [
    'fts_v2_artists_upd',
    `BEFORE UPDATE OF name ON artists BEGIN ${note('albums', 'al.artist = OLD.id')}
      ${note('recordings', 'r.credit IN (SELECT id FROM credits WHERE artist = OLD.id)')}
      ${note('recordings', 'r.id IN (SELECT t.recording FROM album_tracks t JOIN albums a2 ON a2.id = t.album WHERE a2.artist = OLD.id) AND r.album IN (SELECT id FROM albums WHERE artist = OLD.id)')} END`,
  ],
  [
    'fts_v2_artists_del',
    `BEFORE DELETE ON artists BEGIN ${note('albums', 'al.artist = OLD.id')}
      ${note('recordings', 'r.credit IN (SELECT id FROM credits WHERE artist = OLD.id)')}
      ${note('recordings', 'r.id IN (SELECT t.recording FROM album_tracks t JOIN albums a2 ON a2.id = t.album WHERE a2.artist = OLD.id) AND r.album IN (SELECT id FROM albums WHERE artist = OLD.id)')} END`,
  ],
];

const now = () => performance.now();
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms: number) => Bun.sleepSync(ms);

function prepare() {
  db.transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS fts_v2_state (k TEXT PRIMARY KEY, upto INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS fts_v2_dirty (kind TEXT NOT NULL, id INTEGER NOT NULL, title TEXT, artist TEXT, PRIMARY KEY (kind, id));
      INSERT OR IGNORE INTO fts_v2_state VALUES ('albums', 0), ('recordings', 0);
      CREATE VIRTUAL TABLE IF NOT EXISTS fts_albums_v2 USING fts5(title, artist, ${ftsOptions('fts_albums_src')});
      CREATE VIRTUAL TABLE IF NOT EXISTS fts_recordings_v2 USING fts5(title, artist, ${ftsOptions('fts_recordings_src')});`);
    for (const [name, body] of TRIGGERS) db.exec(`CREATE TRIGGER IF NOT EXISTS ${name} ${body}`);
  })();
}

const state = (k: Kind) => Number((db.query('SELECT upto FROM fts_v2_state WHERE k = ?').get(k) as { upto: number }).upto);
const maxId = (k: Kind) => Number((db.query(`SELECT COALESCE(MAX(id), 0) AS m FROM ${KINDS[k].base}`).get() as { m: number }).m);

/** Adds rows (upto, to] to v2 in transactions of about `targetMs`, resizing the batch as it goes. */
function fill(k: Kind, to: number, targetMs = Number(process.env.FTS_TARGET_MS || 80), pauseMs = 25) {
  const { select } = KINDS[k];
  const insert = db.prepare(`INSERT INTO ${KINDS[k].fts}_v2 (rowid, title, artist) ${select(`${KINDS[k].idCol} > ? AND ${KINDS[k].idCol} <= ?`)}`);
  const setUpto = db.prepare('UPDATE fts_v2_state SET upto = ? WHERE k = ?');
  let at = state(k);
  let size = Number(process.env.FTS_START_BATCH || 8000);
  let worst = 0;
  let lastLog = now();
  const started = now();
  const startAt = at;
  while (at < to) {
    const end = Math.min(to, at + size);
    const t = now();
    db.transaction(() => {
      insert.run(at, end);
      setUpto.run(end, k);
    })();
    const ms = now() - t;
    worst = Math.max(worst, ms);
    at = end;
    size = Math.max(1000, Math.min(60000, Math.round(size * Math.min(2, Math.max(0.5, targetMs / Math.max(1, ms))))));
    if (now() - lastLog > 30000) {
      const rate = (at - startAt) / ((now() - started) / 1000);
      log(k, `${at}/${to}`, `${Math.round(rate)} ids/s`, `batch ${size}`, `worst tx ${Math.round(worst)}ms`, `eta ${Math.round((to - at) / rate / 60)}min`);
      db.exec('PRAGMA wal_checkpoint(PASSIVE)');
      lastLog = now();
    }
    if (pauseMs) sleep(pauseMs);
  }
  return worst;
}

/** Incremental merges in short transactions until FTS5 has nothing left to merge. */
function merge(k: Kind, maxRounds = 4000) {
  const fts = `${KINDS[k].fts}_v2`;
  for (let i = 0; i < maxRounds; i++) {
    const before = Number((db.query('SELECT total_changes() AS n').get() as { n: number }).n);
    db.exec(`INSERT INTO ${fts}(${fts}, rank) VALUES ('merge', 200)`);
    const after = Number((db.query('SELECT total_changes() AS n').get() as { n: number }).n);
    if (after - before <= 1) return i;
    sleep(10);
  }
  return maxRounds;
}

/** Moves the noted rows' v2 entries to their current text. */
function catchUp() {
  const rows = db.query('SELECT kind, id, title, artist FROM fts_v2_dirty').all() as Array<{ kind: Kind; id: number; title: string | null; artist: string | null }>;
  for (const r of rows) {
    const fts = `${KINDS[r.kind].fts}_v2`;
    if (r.title !== null) db.query(`INSERT INTO ${fts}(${fts}, rowid, title, artist) VALUES ('delete', ?, ?, ?)`).run(r.id, r.title, r.artist ?? '');
    const cur = db.query(KINDS[r.kind].select(`${KINDS[r.kind].idCol} = ?`)).get(r.id) as { id: number; title: string; artist: string } | null;
    if (cur) db.query(`INSERT INTO ${fts}(rowid, title, artist) VALUES (?, ?, ?)`).run(cur.id, cur.title, cur.artist);
  }
  return rows.length;
}

if (cmd === 'build') {
  prepare();
  for (const k of ['albums', 'recordings'] as const) {
    const to = maxId(k);
    log(`${k}: filling ${state(k)} → ${to}`);
    const worst = fill(k, to);
    log(`${k}: filled, worst transaction ${Math.round(worst)}ms; merging`);
    log(`${k}: merged in ${merge(k)} rounds`);
  }
  db.exec('PRAGMA wal_checkpoint(PASSIVE)');
  log('build done; noted changes so far:', (db.query('SELECT COUNT(*) AS n FROM fts_v2_dirty').get() as { n: number }).n);
} else if (cmd === 'swap') {
  const t = now();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const k of ['albums', 'recordings'] as const) fill(k, maxId(k), 1e9, 0);
    const moved = catchUp();
    for (const [name] of TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS ${name}`);
    db.exec(`
      ALTER TABLE fts_albums RENAME TO fts_albums_old;
      ALTER TABLE fts_recordings RENAME TO fts_recordings_old;
      DROP VIEW IF EXISTS fts_albums_src_old; DROP VIEW IF EXISTS fts_recordings_src_old;
      ALTER TABLE fts_v2_state RENAME TO fts_v2_state_done;
    `);
    // The previous views, kept for a rollback
    const oldViews = db.query("SELECT name, sql FROM sqlite_schema WHERE type = 'view' AND name IN ('fts_albums_src', 'fts_recordings_src')").all() as Array<{ name: string; sql: string }>;
    db.exec('CREATE TABLE IF NOT EXISTS fts_v2_old_views (name TEXT PRIMARY KEY, sql TEXT NOT NULL)');
    for (const v of oldViews) db.query('INSERT OR REPLACE INTO fts_v2_old_views VALUES (?, ?)').run(v.name, v.sql);
    db.exec(`
      DROP VIEW fts_albums_src; DROP VIEW fts_recordings_src;
      CREATE VIEW fts_albums_src AS ${FTS_ALBUMS_SRC_SELECT};
      CREATE VIEW fts_recordings_src AS ${FTS_RECORDINGS_SRC_SELECT};
      ALTER TABLE fts_albums_v2 RENAME TO fts_albums;
      ALTER TABLE fts_recordings_v2 RENAME TO fts_recordings;
      DROP TABLE fts_v2_dirty;
    `);
    db.exec('COMMIT');
    log(`swapped in ${Math.round(now() - t)}ms; ${moved} noted rows moved`);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
} else if (cmd === 'drop-old') {
  db.exec('DROP TABLE IF EXISTS fts_albums_old; DROP TABLE IF EXISTS fts_recordings_old; DROP TABLE IF EXISTS fts_v2_old_views; DROP TABLE IF EXISTS fts_v2_state_done;');
  log('previous index dropped');
} else if (cmd === 'rollback') {
  const views = db.query('SELECT name, sql FROM fts_v2_old_views').all() as Array<{ name: string; sql: string }>;
  db.transaction(() => {
    db.exec(`ALTER TABLE fts_albums RENAME TO fts_albums_v2; ALTER TABLE fts_recordings RENAME TO fts_recordings_v2;
      ALTER TABLE fts_albums_old RENAME TO fts_albums; ALTER TABLE fts_recordings_old RENAME TO fts_recordings;
      DROP VIEW fts_albums_src; DROP VIEW fts_recordings_src;`);
    for (const v of views) db.exec(v.sql);
  })();
  log('previous index back in place; restore the previous server code and restart');
} else {
  console.log('usage: build | swap | drop-old | rollback [db]');
}
