/**
 * Towns and cities (GeoNames cities5000, CC BY 4.0), kept in the app database so that finding a place,
 * naming the town near a position and working out a venue's time zone never ask anyone else.
 */
import type { Database } from 'bun:sqlite';
import path from 'node:path';
import { db as defaultDb, getSetting, setSetting } from '../db';
import { distanceKm, type LivePlace } from '../../src/services/live';
import { foldSearch } from '../../src/services/searchText';
import { liveReady } from './store';

const PLACES_FILE = path.join(import.meta.dir, 'places.tsv.gz');
const PLACES_VERSION = '2026-12-26';

export interface PlaceRow extends LivePlace {
  population: number;
  tz: string;
}
const COLS = 'id, name, region, country, lat, lng, population, tz';
export const publicPlace = (p: LivePlace): LivePlace => ({ id: p.id, name: p.name, region: p.region, country: p.country, lat: p.lat, lng: p.lng });

/** Loads the places file once per database, in slices so the server keeps answering meanwhile. */
export async function seedPlaces(db: Database = defaultDb, opts: { limit?: number } = {}): Promise<number> {
  if (!liveReady(db) || process.env.MIGRATIONS_LOCKED === 'true') return 0;
  const have = (db.query('SELECT COUNT(*) AS c FROM live_places').get() as { c: number }).c;
  if (have > 0 && (db !== defaultDb || getSetting('live_places_version') === PLACES_VERSION)) return 0;
  const lines = Buffer.from(Bun.gunzipSync(new Uint8Array(await Bun.file(PLACES_FILE).arrayBuffer()))).toString('utf8').split('\n');
  const insert = db.prepare('INSERT OR REPLACE INTO live_places (id, name, name_key, alt_keys, region, country, lat, lng, population, tz) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const save = db.transaction((part: string[]) => {
    for (const line of part) {
      const [id, name, alt, region, country, lat, lng, pop, tz] = line.split('\t');
      if (!id || !name || !tz) continue;
      insert.run(Number(id), name, foldSearch(name), alt ? `|${alt}|` : '', region || '', country || '', Number(lat), Number(lng), Number(pop), tz);
    }
  });
  const end = Math.min(lines.length, opts.limit ?? lines.length);
  for (let i = 0; i < end; i += 2000) {
    save(lines.slice(i, Math.min(end, i + 2000)));
    await Bun.sleep(0);
  }
  if (db === defaultDb) setSetting('live_places_version', PLACES_VERSION);
  return end;
}

export const placeById = (id: number, db: Database = defaultDb): PlaceRow | null =>
  (db.query(`SELECT ${COLS} FROM live_places WHERE id = ?`).get(id) as PlaceRow | null) ?? null;

const like = (s: string) => s.replace(/[\\%_]/g, m => `\\${m}`);

/** Places whose name starts with what was typed; "leeds al" or "leeds, us" narrows by region or country. */
export function searchPlaces(raw: string, limit = 6, db: Database = defaultDb): PlaceRow[] {
  const q = foldSearch(raw);
  if (q.length < 2) return [];
  const starts = (text: string, n: number) =>
    db.query(`SELECT ${COLS} FROM live_places WHERE name_key >= ? AND name_key < ? ORDER BY name_key = ? DESC, population DESC LIMIT ?`).all(text, `${text}\uffff`, text, n) as PlaceRow[];
  let rows = starts(q, limit);
  const words = q.split(' ');
  // The last words name a region or country
  for (let cut = words.length - 1; rows.length === 0 && cut >= 1; cut--) {
    const where = words.slice(cut).join(' ');
    rows = starts(words.slice(0, cut).join(' '), 60)
      .filter(p => foldSearch(p.region).startsWith(where) || foldSearch(p.country).startsWith(where) || foldSearch(countryName(p.country)).startsWith(where))
      .slice(0, limit);
  }
  if (rows.length < limit) {
    const seen = new Set(rows.map(r => r.id));
    const alt = db.query(`SELECT ${COLS} FROM live_places WHERE alt_keys LIKE ? ESCAPE '\\' ORDER BY alt_keys LIKE ? ESCAPE '\\' DESC, population DESC LIMIT ?`).all(`%|${like(q)}%`, `%|${like(q)}|%`, limit) as PlaceRow[];
    const exact = alt.filter(r => !seen.has(r.id));
    // A big city under another name ("Cologne" for Köln) comes before a hamlet that merely starts the same
    rows = [...rows, ...exact].sort((a, b) => Number(b.population > 100_000) - Number(a.population > 100_000) || 0).slice(0, limit);
  }
  return rows;
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
export function countryName(code: string): string {
  try {
    return regionNames.of(code) || code;
  } catch {
    return code;
  }
}

/** The town a position is in or near: the largest within 8 km, else the closest. */
export function nearestPlace(lat: number, lng: number, db: Database = defaultDb): PlaceRow | null {
  for (const span of [0.3, 1.5, 6]) {
    const wide = Math.min(180, span / Math.max(0.05, Math.cos((lat * Math.PI) / 180)));
    const rows = db.query(`SELECT ${COLS} FROM live_places WHERE lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?`).all(lat - span, lat + span, lng - wide, lng + wide) as PlaceRow[];
    if (!rows.length) continue;
    const far = rows.map(p => ({ p, km: distanceKm(lat, lng, p.lat, p.lng) })).sort((a, b) => a.km - b.km);
    const close = far.filter(r => r.km <= 8).sort((a, b) => b.p.population - a.p.population);
    return (close[0] ?? far[0])!.p;
  }
  return null;
}

/** A venue known only by its area's name: taken when one place clearly has that name. */
export function placeForArea(name: string, db: Database = defaultDb): PlaceRow | null {
  const key = foldSearch(name);
  if (!key) return null;
  const rows = db.query(`SELECT ${COLS} FROM live_places WHERE name_key = ? OR alt_keys LIKE ? ESCAPE '\\' ORDER BY population DESC LIMIT 2`).all(key, `%|${like(key)}|%`) as PlaceRow[];
  const [first, second] = rows;
  if (!first || first.population < 20_000) return null;
  return !second || first.population >= second.population * 4 ? first : null;
}
