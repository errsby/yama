/**
 * Keeping listings current. Pages read local tables only; when what they need is missing or old they ask here,
 * and a background worker fetches it from the sources, once, for everyone (see README.md for why this is a
 * sibling of smart healing and not a kind of it).
 *
 * One row per thing worth refreshing (live_refresh): a whole feed, an area, an artist, a marked show.
 */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from '../db';
import { BudgetExhausted } from '../heal/limits';
import { distanceKm, type LiveCoverage } from '../../src/services/live';
import { ingestListings, pruneListings, type EventChange } from './ingest';
import { activeProviders, hasAreaListings, providerById } from './providers';
import { ProviderBusy } from './providers/types';
import { artistKey, liveReady } from './store';

const HOUR = 3_600_000;
const TTL: Record<string, number> = { feed: 24 * HOUR, area: 24 * HOUR, artist: 48 * HOUR, show: 24 * HOUR };
/** On someone's screen, then shows people marked, then the daily feeds. */
export const PRIORITY = { view: 1, marked: 4, feed: 5 };
const MAX_TRIES = 6;

type Kind = 'feed' | 'area' | 'artist' | 'show';
interface RefreshRow {
  key: string;
  kind: Kind;
  params: string;
  status: 'idle' | 'queued' | 'running';
  run_after: number;
  fetched_at: number | null;
  tries: number;
  error: string;
}
interface Need {
  key: string;
  kind: Kind;
  params: Record<string, unknown>;
}

/** Off with LIVE_REFRESH=false, and wherever background jobs are left to another server on the same database. */
export const refreshEnabled = (): boolean => process.env.LIVE_REFRESH !== 'false' && process.env.DISABLE_ART_JOBS !== 'true' && process.env.MIGRATIONS_LOCKED !== 'true';

// ------------------------------------------------------------------ what a page needs

const CELL = 0.5;
const RADII = [60, 120, 250, 550];
/**
 * An area search is sent as the middle of a half-degree square (about 50 km) with room to spare, so a source
 * never learns where anyone is, and everyone in a region shares one fetch.
 */
export function areaCell(lat: number, lng: number, radiusKm: number): { lat: number; lng: number; radiusKm: number } {
  const snap = (v: number) => Number((Math.floor(v / CELL) * CELL + CELL / 2).toFixed(2));
  const cell = { lat: snap(lat), lng: snap(lng) };
  const need = radiusKm + distanceKm(lat, lng, cell.lat, cell.lng);
  return { ...cell, radiusKm: RADII.find(r => r >= need) ?? RADII[RADII.length - 1]! };
}

export function areaNeeds(lat: number, lng: number, radiusKm: number, db: Database = defaultDb): Need[] {
  const c = areaCell(lat, lng, radiusKm);
  return activeProviders()
    .filter(p => p.area)
    .map(p => {
      // A wider search of the same square already covers this one
      const wider = RADII.filter(r => r >= c.radiusKm).map(r => `area:${p.id}:${c.lat},${c.lng}:${r}`);
      const have = wider.find(k => isFresh(rowOf(k, db), 'area'));
      const key = have ?? wider[0]!;
      return { key, kind: 'area' as const, params: { provider: p.id, lat: c.lat, lng: c.lng, radiusKm: Number(key.split(':')[3]) } };
    });
}
export const artistNeeds = (name: string, mbid = ''): Need[] =>
  artistKey(name)
    ? activeProviders().filter(p => p.artist).map(p => ({ key: `artist:${p.id}:${mbid || artistKey(name)}`, kind: 'artist' as const, params: { provider: p.id, name: name.slice(0, 160), mbid } }))
    : [];
export const feedNeeds = (): Need[] => activeProviders().filter(p => p.feed).map(p => ({ key: `feed:${p.id}`, kind: 'feed' as const, params: { provider: p.id } }));

const rowOf = (key: string, db: Database) => db.query('SELECT * FROM live_refresh WHERE key = ?').get(key) as RefreshRow | null;
const isFresh = (row: RefreshRow | null, kind: Kind, now = Date.now()) => Boolean(row?.fetched_at && now - row.fetched_at < TTL[kind]!);

/** Queues what isn't fresh. `allowed` is asked before anything new is queued (the caller's rate limit). */
export function requestRefresh(needs: Need[], priority: number, db: Database = defaultDb, allowed: () => boolean = () => true): void {
  if (!needs.length || !refreshEnabled()) return;
  const now = Date.now();
  for (const n of needs) {
    const row = rowOf(n.key, db);
    if (row && row.status !== 'idle') {
      db.prepare('UPDATE live_refresh SET priority = MIN(priority, ?) WHERE key = ?').run(priority, n.key);
      continue;
    }
    if (isFresh(row, n.kind, now) || (row && row.run_after > now) || !allowed()) continue;
    db.prepare(
      `INSERT INTO live_refresh (key, kind, params, status, priority, queued_at) VALUES (?, ?, ?, 'queued', ?, ?)
       ON CONFLICT (key) DO UPDATE SET status = 'queued', priority = excluded.priority, queued_at = excluded.queued_at`
    ).run(n.key, n.kind, JSON.stringify(n.params), priority, now);
  }
  kickLiveWorker(db);
}

/** How current the data behind these needs is, for the page to say so and to know whether to ask again. */
export function coverageOf(needs: Need[], db: Database = defaultDb): LiveCoverage {
  const all = [...needs, ...feedNeeds()];
  const now = Date.now();
  let updatedAt: number | null = null;
  let updating = false;
  let stale = false;
  for (const n of all) {
    const row = rowOf(n.key, db);
    // A busy source is retried later; the page doesn't wait on it
    if (row && row.status !== 'idle' && row.tries < 2 && row.run_after < now + 30_000 && refreshEnabled()) updating ||= n.kind !== 'feed' || !row.fetched_at;
    if (row?.fetched_at) updatedAt = updatedAt === null ? row.fetched_at : Math.min(updatedAt, row.fetched_at);
    if (!isFresh(row, n.kind, now)) stale = true;
  }
  return {
    state: updating ? 'updating' : stale ? 'stale' : 'fresh',
    updatedAt,
    listings: hasAreaListings(),
    sources: activeProviders().map(p => p.label),
  };
}

// ------------------------------------------------------------------ the worker

type ChangeListener = (changes: EventChange[], db: Database) => void;
let onChanges: ChangeListener = () => {};
/** Told about every change to a show, after it is saved (notify.ts). */
export const setChangeListener = (l: ChangeListener): void => {
  onChanges = l;
};

async function run(row: RefreshRow, db: Database): Promise<number> {
  const params = JSON.parse(row.params) as { provider: string; lat: number; lng: number; radiusKm: number; name: string; mbid: string; externalId: string; from?: number };
  const provider = providerById(params.provider);
  if (!provider?.configured()) return 0;
  // The first look at a source or an area is a baseline, not news
  const announced = row.fetched_at !== null;
  let found = 0;
  const save = (listings: Parameters<typeof ingestListings>[0]) => {
    found += listings.length;
    const changes = ingestListings(listings, { announced }, db);
    if (changes.length) onChanges(changes, db);
  };
  if (row.kind === 'area') await provider.area?.(params, save);
  else if (row.kind === 'artist') save((await provider.artist?.({ name: params.name, mbid: params.mbid })) ?? []);
  else if (row.kind === 'show') {
    const l = await provider.show?.(params.externalId);
    if (l) save([l]);
  } else {
    await provider.feed?.(params.from ?? 0, (listings, next) => {
      save(listings);
      // A run that stops part way picks up from here
      db.prepare('UPDATE live_refresh SET params = ? WHERE key = ?').run(JSON.stringify({ provider: params.provider, from: next }), row.key);
    });
    db.prepare('UPDATE live_refresh SET params = ? WHERE key = ?').run(JSON.stringify({ provider: params.provider }), row.key);
  }
  return found;
}

/** Runs the next due job. Returns false when nothing is due. */
export async function refreshOne(db: Database = defaultDb): Promise<boolean> {
  const row = db.query("SELECT * FROM live_refresh WHERE status = 'queued' AND run_after <= ? ORDER BY priority, queued_at LIMIT 1").get(Date.now()) as RefreshRow | null;
  if (!row || db.prepare("UPDATE live_refresh SET status = 'running' WHERE key = ? AND status = 'queued'").run(row.key).changes === 0) return false;
  try {
    const found = await run(row, db);
    db.prepare("UPDATE live_refresh SET status = 'idle', fetched_at = ?, found = ?, tries = 0, run_after = 0, error = '' WHERE key = ?").run(Date.now(), found, row.key);
  } catch (err) {
    const budget = err instanceof BudgetExhausted;
    const wait = budget ? err.retryInMs : err instanceof ProviderBusy ? err.retryInMs : 15 * 60_000;
    const tries = row.tries + (budget ? 0 : 1);
    const message = (err instanceof Error ? err.message : 'failed').slice(0, 200);
    // Given up for now: idle, and free to be asked again after a rest
    const over = tries >= MAX_TRIES;
    db.prepare('UPDATE live_refresh SET status = ?, tries = ?, run_after = ?, error = ? WHERE key = ?').run(over ? 'idle' : 'queued', over ? 0 : tries, Date.now() + (over ? 6 * HOUR : wait * Math.max(1, tries)), message, row.key);
    if (!budget) console.warn(`[live] ${row.kind} refresh from ${(JSON.parse(row.params) as { provider: string }).provider}: ${message}`);
  }
  return true;
}

let working = false;
let kickTimer: ReturnType<typeof setTimeout> | null = null;
export function kickLiveWorker(db: Database = defaultDb): void {
  if (working || !started || kickTimer) return;
  kickTimer = setTimeout(async () => {
    kickTimer = null;
    if (working) return;
    working = true;
    try {
      while (started && refreshEnabled() && (await refreshOne(db))) await Bun.sleep(20);
    } catch (err) {
      console.warn('[live] refresh worker:', err instanceof Error ? err.message : err);
    } finally {
      working = false;
    }
  }, 50);
}

/** Feeds that are due, and shows people marked (so a change or cancellation is noticed). */
export function queueDue(db: Database = defaultDb): void {
  requestRefresh(feedNeeds(), PRIORITY.feed, db);
  const marked = db
    .query(
      `SELECT DISTINCT l.provider, l.external_id FROM live_attendance a JOIN live_events e ON e.id = a.event_id AND e.past_after > ? AND e.fixture = 0
         JOIN live_listings l ON l.event_id = e.id WHERE a.status <> 'went' LIMIT 500`
    )
    .all(Date.now()) as { provider: string; external_id: string }[];
  requestRefresh(
    marked.filter(m => providerById(m.provider)?.configured() && providerById(m.provider)?.show).map(m => ({ key: `show:${m.provider}:${m.external_id}`, kind: 'show' as const, params: { provider: m.provider, externalId: m.external_id } })),
    PRIORITY.marked,
    db
  );
}

let started = false;
let timer: ReturnType<typeof setInterval> | null = null;
let lastPrune = 0;
export function startLiveRefresh(everyTick: (db: Database) => void, db: Database = defaultDb): () => void {
  if (started || !liveReady(db) || !refreshEnabled()) return () => {};
  started = true;
  // Jobs a restart cut off
  db.exec("UPDATE live_refresh SET status = 'queued' WHERE status = 'running'");
  const tick = () => {
    try {
      queueDue(db);
      if (Date.now() - lastPrune > 24 * HOUR) {
        lastPrune = Date.now();
        pruneListings(db);
        db.prepare("DELETE FROM live_refresh WHERE status = 'idle' AND COALESCE(fetched_at, 0) < ? AND run_after < ?").run(Date.now() - 90 * 24 * HOUR, Date.now());
      }
      everyTick(db);
      kickLiveWorker(db);
    } catch (err) {
      console.warn('[live] tick:', err instanceof Error ? err.message : err);
    }
  };
  const first = setTimeout(tick, 5000);
  timer = setInterval(tick, 10 * 60_000);
  return () => {
    started = false;
    clearTimeout(first);
    if (timer) clearInterval(timer);
  };
}
