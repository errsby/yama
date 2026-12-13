/**
 * Merged artists: when two catalogue artist rows turn out to be one artist, smart healing (server/heal/kinds/
 * duplicates.ts) moves everything onto one of them and records the other here as a redirect. The merged row
 * is kept, never deleted: pages and libraries that hold its id still open, through the redirect, and
 * `bun run heal revert <id>` can take the merge back.
 *
 * Read side only (search hides merged rows, lookups follow the redirect). Writes are in catalogWrite.ts.
 */
import type { Database } from 'bun:sqlite';

export const ARTIST_MERGES_SQL = `CREATE TABLE IF NOT EXISTS artist_merges (
  from_id INTEGER PRIMARY KEY,
  to_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  by TEXT NOT NULL DEFAULT ''
)`;

// Whether the table exists, per database. The read-only catalogue service is another process, so the answer
// is only trusted for ten seconds there; this process's own merges reset it at once.
const known = new WeakMap<Database, { has: boolean; at: number }>();

export function hasArtistMerges(db: Database): boolean {
  const k = known.get(db);
  if (k && (k.has || Date.now() - k.at < 10_000)) return k.has;
  let has = false;
  try {
    has = Boolean(db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'artist_merges'").get());
  } catch {
    has = false;
  }
  known.set(db, { has, at: Date.now() });
  return has;
}

export function noteArtistMergesTable(db: Database): void {
  known.set(db, { has: true, at: Date.now() });
}

/** SQL to add to a WHERE on `artists` (aliased or not) that leaves merged rows out. '' when nothing was merged. */
export function notMerged(db: Database, idColumn = 'id'): string {
  return hasArtistMerges(db) ? ` AND ${idColumn} NOT IN (SELECT from_id FROM artist_merges)` : '';
}

/** The artist a merged row now points at (following chains), or the id itself. */
export function resolveArtistId(db: Database, id: number): number {
  if (!hasArtistMerges(db)) return id;
  const q = db.query('SELECT to_id FROM artist_merges WHERE from_id = ?');
  let cur = id;
  for (let i = 0; i < 5; i++) {
    const r = q.get(cur) as { to_id: number } | null;
    if (!r) break;
    cur = r.to_id;
  }
  return cur;
}

export function isMergedArtist(db: Database, id: number): boolean {
  return hasArtistMerges(db) && Boolean(db.query('SELECT 1 FROM artist_merges WHERE from_id = ?').get(id));
}
