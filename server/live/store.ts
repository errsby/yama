/** Live: shared basics for the server side: readiness, keys, the catalogue handle and the fixture gate. */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from '../db';
import { matchKey } from '../../src/services/matchKeys';

let catalog: Database | null = null;
/** The shared music catalogue (artist identities, related artists). Tests pass their own or none. */
export const setLiveCatalog = (db: Database | null): void => {
  catalog = db;
};
export const liveCatalog = (): Database | null => catalog;

const ready = new WeakMap<Database, boolean>();
/**
 * Whether this database has the Live tables. A server whose schema is locked (staging on a shared database)
 * can run this code before the migration does: Live then says it isn't available instead of failing.
 */
export function liveReady(db: Database = defaultDb): boolean {
  if (ready.get(db)) return true;
  const ok = Boolean(db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'live_attendance'").get());
  if (ok) ready.set(db, true);
  return ok;
}

/**
 * Example shows for development (scripts/liveFixtures.ts) carry fixture = 1 and are left out of every read
 * unless LIVE_FIXTURES=true, which a production server never honours: NODE_ENV=production, a public HOST
 * name or the deployed service's checkout each switch it off. When off, any fixture rows are deleted at start.
 */
export function fixturesAllowed(env: Record<string, string | undefined> = process.env, cwd = process.cwd()): boolean {
  if (env.LIVE_FIXTURES !== 'true') return false;
  if (env.NODE_ENV === 'production' || env.INVOCATION_ID) return false; // INVOCATION_ID: started by systemd
  return !/\/fmsort(-staging|-dev)?\/?$/.test(cwd);
}
export const fixtureSql = (alias = 'e'): string => (fixturesAllowed() ? '1' : `${alias}.fixture = 0`);

/** An artist's name for matching. Names made only of signs ("!!!") keep themselves. */
export const artistKey = (name: string): string => matchKey(name) || String(name || '').trim().toLowerCase();

export const placeholders = (n: number): string => Array(n).fill('?').join(',');
export const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const num = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
export const httpsUrl = (v: unknown): string => {
  const s = str(v, 1000).replace(/^http:\/\//i, 'https://');
  return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
};

/** A merged duplicate leads to the show it was merged into. */
export function resolveEventId(id: string, db: Database = defaultDb): string | null {
  let cur = id;
  for (let i = 0; i < 5; i++) {
    const row = db.query('SELECT merged_into FROM live_events WHERE id = ?').get(cur) as { merged_into: string | null } | null;
    if (!row) return null;
    if (!row.merged_into) return cur;
    cur = row.merged_into;
  }
  return null;
}
