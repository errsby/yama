/**
 * Turns listings into shows. Every listing is kept as its provider gave it; the show people see is worked
 * out from all of its listings, so a better source arriving later improves it and nothing is lost.
 *
 * Same show: the same night, the same venue (name in the same town, or within a kilometre) and a shared
 * artist, or the same title. Two listings from one provider stay two shows unless they also share the
 * start time (an early and a late show), which is how ticket packages for one show are folded together.
 */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from '../db';
import { addDays, distanceKm, isLocalDate, zonedTime, type LiveStatus } from '../../src/services/live';
import { foldSearch } from '../../src/services/searchText';
import { nearestPlace } from './places';
import { providerById } from './providers';
import type { Listing } from './providers/types';
import { artistKey, placeholders, resolveEventId } from './store';

export interface EventChange {
  eventId: string;
  isNew: boolean;
  status: { from: LiveStatus; to: LiveStatus } | null;
  date: { from: string; to: string } | null;
}
export interface IngestOptions {
  /** false on the first ever read of a source or area: those shows weren't just announced, we just looked. */
  announced?: boolean;
  fixture?: boolean;
  now?: number;
}

interface EventRow {
  id: string;
  name: string;
  status: LiveStatus;
  local_date: string;
  local_time: string | null;
  previous_date: string | null;
  venue_id: string | null;
  lat: number | null;
  lng: number | null;
}

const hash = (s: string) => new Bun.CryptoHasher('sha256').update(s).digest('hex').slice(0, 16);
const priorityOf = (provider: string) => providerById(provider)?.priority ?? 9;

/** "The Roundhouse" and "Roundhouse, London" are one venue's names. */
const venueKey = (name: string, city: string) => {
  const key = foldSearch(name).replace(/^the /, '');
  const town = foldSearch(city);
  return town && key.endsWith(` ${town}`) ? key.slice(0, -town.length - 1) : key;
};

function saveVenue(l: Listing, db: Database): { id: string | null; tz: string; lat: number | null; lng: number | null } {
  const v = l.venue;
  if (!v?.name) return { id: null, tz: l.tz, lat: null, lng: null };
  const key = venueKey(v.name, v.city);
  const known = v.externalId
    ? (db.query('SELECT v.* FROM live_venue_ids i JOIN live_venues v ON v.id = i.venue_id WHERE i.provider = ? AND i.external_id = ?').get(l.provider, v.externalId) as any)
    : null;
  let row = known;
  if (!row) {
    const same = db.query('SELECT * FROM live_venues WHERE name_key = ? LIMIT 50').all(key) as any[];
    row = same.find(s =>
      s.lat !== null && v.lat !== null && v.lng !== null ? distanceKm(s.lat, s.lng, v.lat, v.lng) < 1.5 : Boolean(v.city) && foldSearch(s.city) === foldSearch(v.city) && (!s.country || !v.country || s.country === v.country)
    );
  }
  const near = v.lat !== null && v.lng !== null && (!v.tz && !l.tz || !v.country) ? nearestPlace(v.lat, v.lng, db) : null;
  const tz = v.tz || l.tz || near?.tz || row?.tz || '';
  if (!row) {
    const id = `vn_${hash(`${l.provider}|${v.externalId || `${key}|${foldSearch(v.city)}`}`)}`;
    db.prepare('INSERT OR IGNORE INTO live_venues (id, name, name_key, address, city, region, country, lat, lng, tz) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      id, v.name, key, v.address, v.city, v.region || near?.region || '', v.country || near?.country || '', v.lat, v.lng, tz
    );
    row = { id, lat: v.lat, lng: v.lng, tz };
  } else {
    // Fill blanks only, so sources don't take turns renaming a venue
    db.prepare(
      `UPDATE live_venues SET address = CASE WHEN address = '' THEN ? ELSE address END, city = CASE WHEN city = '' THEN ? ELSE city END,
         region = CASE WHEN region = '' THEN ? ELSE region END, country = CASE WHEN country = '' THEN ? ELSE country END,
         lat = COALESCE(lat, ?), lng = COALESCE(lng, ?), tz = CASE WHEN tz = '' THEN ? ELSE tz END WHERE id = ?`
    ).run(v.address, v.city, v.region || near?.region || '', v.country || near?.country || '', v.lat, v.lng, tz, row.id);
  }
  if (v.externalId) db.prepare('INSERT OR IGNORE INTO live_venue_ids (provider, external_id, venue_id) VALUES (?, ?, ?)').run(l.provider, v.externalId, row.id);
  return { id: row.id, tz, lat: row.lat ?? v.lat, lng: row.lng ?? v.lng };
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Another show this listing is a second listing of. */
function findSame(l: Listing, venue: { id: string | null; lat: number | null; lng: number | null }, exceptId: string, db: Database, fixture: boolean): string | null {
  const nearby = venue.lat !== null && venue.lng !== null;
  const rows = db
    .query(
      `SELECT id, name, local_time, venue_id, lat, lng FROM live_events
        WHERE local_date = ? AND merged_into IS NULL AND id <> ? AND fixture = ? AND (venue_id = ? OR (? AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?)) LIMIT 100`
    )
    .all(l.date, exceptId, fixture ? 1 : 0, venue.id, nearby ? 1 : 0, (venue.lat ?? 0) - 0.02, (venue.lat ?? 0) + 0.02, (venue.lng ?? 0) - 0.05, (venue.lng ?? 0) + 0.05) as EventRow[];
  const keys = new Map(l.artists.map(a => [artistKey(a.name), a.mbid]));
  const ids = new Set(l.artists.map(a => a.mbid).filter(Boolean));
  const title = foldSearch(l.name);
  for (const r of rows) {
    if (r.venue_id !== venue.id && !(nearby && r.lat !== null && r.lng !== null && distanceKm(r.lat, r.lng, venue.lat!, venue.lng!) < 1)) continue;
    const artists = db.query('SELECT name_key, mbid FROM live_event_artists WHERE event_id = ?').all(r.id) as { name_key: string; mbid: string }[];
    const shared = artists.some(a => (a.mbid && ids.has(a.mbid)) || (keys.has(a.name_key) && !(a.mbid && keys.get(a.name_key) && a.mbid !== keys.get(a.name_key))));
    if (!shared && !(title && foldSearch(r.name) === title)) continue;
    const ownProvider = Boolean(db.query('SELECT 1 FROM live_listings WHERE event_id = ? AND provider = ? LIMIT 1').get(r.id, l.provider));
    if (ownProvider ? l.time !== r.local_time : l.time && r.local_time && Math.abs(minutes(l.time) - minutes(r.local_time)) > 150) continue;
    return r.id;
  }
  return null;
}

/** When a show stops being upcoming: six hours after it starts, or early the next morning when no time is known. */
export function eventTimes(l: { date: string; endDate: string | null; time: string | null; tz: string }): { startsAt: number; pastAfter: number } {
  const tz = l.tz || 'UTC';
  const startsAt = zonedTime(l.date, l.time || '12:00', tz);
  const last = l.endDate && l.endDate > l.date ? l.endDate : l.date;
  const pastAfter = l.time && last === l.date ? startsAt + 6 * 3_600_000 : zonedTime(addDays(last, 1), '04:00', tz);
  return { startsAt, pastAfter };
}

/** Works a show out from its listings. Returns what changed that people who marked it should know. */
export function rebuildEvent(id: string, db: Database = defaultDb, now = Date.now()): Omit<EventChange, 'isNew'> | null {
  const before = db.query('SELECT * FROM live_events WHERE id = ?').get(id) as (EventRow & { first_seen_at: number }) | null;
  const listings = (db.query('SELECT provider, data FROM live_listings WHERE event_id = ? ORDER BY provider, external_id').all(id) as { provider: string; data: string }[])
    .map(r => JSON.parse(r.data) as Listing)
    .sort((a, b) => priorityOf(a.provider) - priorityOf(b.provider));
  const main = listings[0];
  if (!before || !main) return null;
  const pick = <T,>(get: (l: Listing) => T | null | '' | undefined): T | null => {
    for (const l of listings) {
      const v = get(l);
      if (v !== null && v !== undefined && v !== '') return v as T;
    }
    return null;
  };
  // A cancellation is believed from any source: sending someone to a cancelled show is the worse mistake
  const moved = main.date !== before.local_date;
  const previous = moved ? before.local_date : before.previous_date;
  const status: LiveStatus = listings.some(l => l.status === 'cancelled')
    ? 'cancelled'
    : listings.some(l => l.status === 'postponed')
      ? 'postponed'
      : main.status === 'rescheduled' || previous
        ? 'rescheduled'
        : 'scheduled';

  const artists: Listing['artists'] = [];
  for (const l of listings) {
    for (const a of l.artists) {
      const key = artistKey(a.name);
      const same = artists.find(x => (a.mbid && x.mbid === a.mbid) || (artistKey(x.name) === key && !(a.mbid && x.mbid && a.mbid !== x.mbid)));
      if (same) {
        same.mbid ||= a.mbid;
        same.image ||= a.image;
      } else artists.push({ ...a, headliner: a.headliner && (l === main || !main.artists.length) });
    }
  }
  const venueRow = db.query('SELECT * FROM live_venues WHERE id = ?').get(before.venue_id) as any;
  const tz = pick(l => l.tz) || venueRow?.tz || '';
  const time = pick(l => (l.date === main.date ? l.time : null));
  const endDate = pick(l => l.endDate);
  const { startsAt, pastAfter } = eventTimes({ date: main.date, endDate, time, tz });
  const price = pick(l => l.price);
  const hay = ` ${foldSearch([main.name, ...artists.map(a => a.name), venueRow?.name, venueRow?.city, venueRow?.region].filter(Boolean).join(' '))}`;
  db.prepare(
    `UPDATE live_events SET kind = ?, name = ?, status = ?, local_date = ?, end_date = ?, local_time = ?, previous_date = ?, tz = ?, starts_at = ?, past_after = ?,
       lat = ?, lng = ?, genre = ?, image_url = ?, price_min = ?, price_max = ?, currency = ?, on_sale_at = ?, sale_state = ?, hay = ?, updated_at = ? WHERE id = ?`
  ).run(
    listings.some(l => l.kind === 'festival') ? 'festival' : 'concert', main.name, status, main.date, endDate, time, previous === main.date ? null : previous, tz, startsAt, pastAfter,
    venueRow?.lat ?? null, venueRow?.lng ?? null, pick(l => l.genre) || '', pick(l => l.image) || artists.find(a => a.image)?.image || '',
    price?.min ?? null, price?.max ?? null, price?.currency || '', pick(l => l.onSaleAt), pick(l => l.sale) || '', hay, now, id
  );
  db.prepare('DELETE FROM live_event_artists WHERE event_id = ?').run(id);
  const add = db.prepare('INSERT INTO live_event_artists (event_id, position, name, name_key, mbid, headliner, image_url) VALUES (?, ?, ?, ?, ?, ?, ?)');
  artists.forEach((a, i) => add.run(id, i, a.name, artistKey(a.name), a.mbid, a.headliner ? 1 : 0, a.image));
  return {
    eventId: id,
    status: status !== before.status ? { from: before.status, to: status } : null,
    date: moved ? { from: before.local_date, to: main.date } : null,
  };
}

/** Folds one show into another: its listings, and everyone who marked it. */
export function mergeEvents(fromId: string, intoId: string, db: Database = defaultDb): void {
  if (fromId === intoId) return;
  db.prepare('UPDATE live_listings SET event_id = ? WHERE event_id = ?').run(intoId, fromId);
  // Someone who marked both keeps their mark on the one that stays
  db.prepare('UPDATE OR IGNORE live_attendance SET event_id = ? WHERE event_id = ?').run(intoId, fromId);
  db.prepare('DELETE FROM live_attendance WHERE event_id = ?').run(fromId);
  db.prepare('DELETE FROM live_event_artists WHERE event_id = ?').run(fromId);
  db.prepare('UPDATE live_events SET merged_into = ? WHERE id = ? OR merged_into = ?').run(intoId, fromId, fromId);
}

export const validListing = (l: Listing): boolean => Boolean(l.externalId && l.name && isLocalDate(l.date));

export function ingestListings(listings: Listing[], options: IngestOptions = {}, db: Database = defaultDb): EventChange[] {
  const now = options.now ?? Date.now();
  const announced = options.announced !== false;
  const fixture = options.fixture === true;
  const changes: EventChange[] = [];
  const one = (l: Listing) => {
    const venue = saveVenue(l, db);
    const full: Listing = { ...l, tz: l.tz || venue.tz };
    const stored = db.query('SELECT event_id FROM live_listings WHERE provider = ? AND external_id = ?').get(l.provider, l.externalId) as { event_id: string } | null;
    let eventId = stored ? resolveEventId(stored.event_id, db) : null;
    let isNew = false;
    if (!eventId) eventId = findSame(full, venue, '', db, fixture);
    if (!eventId) {
      eventId = `ev_${hash(`${l.provider}|${l.externalId}`)}`;
      const t = eventTimes(full);
      isNew = db
        .prepare(
          `INSERT OR IGNORE INTO live_events (id, name, local_date, starts_at, past_after, venue_id, announced, fixture, first_seen_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(eventId, l.name, l.date, t.startsAt, t.pastAfter, venue.id, announced ? 1 : 0, fixture ? 1 : 0, now, now).changes > 0;
    }
    db.prepare(
      `INSERT INTO live_listings (provider, external_id, event_id, url, data, seen_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (provider, external_id) DO UPDATE SET event_id = excluded.event_id, url = excluded.url, data = excluded.data, seen_at = excluded.seen_at`
    ).run(l.provider, l.externalId, eventId, l.url, JSON.stringify(full), now);
    if (stored && venue.id) {
      // Moved to another room: the leading source says where
      const lead = db.query('SELECT provider FROM live_listings WHERE event_id = ?').all(eventId) as { provider: string }[];
      if (lead.every(x => priorityOf(x.provider) >= priorityOf(l.provider))) db.prepare('UPDATE live_events SET venue_id = ? WHERE id = ?').run(venue.id, eventId);
    }
    const change = rebuildEvent(eventId, db, now);
    if (change?.date) {
      // On its new date it may be a show another source already lists there
      const same = findSame(full, venue, eventId, db, fixture);
      if (same) {
        mergeEvents(same, eventId, db);
        rebuildEvent(eventId, db, now);
      }
    }
    if (change) changes.push({ ...change, isNew });
  };
  const run = db.transaction((part: Listing[]) => part.forEach(one));
  const ok = listings.filter(validListing);
  for (let i = 0; i < ok.length; i += 100) run(ok.slice(i, i + 100));
  return changes;
}

/**
 * Drops listings the sources no longer have reason to be kept: shows long past, and upcoming ones a source
 * stopped listing. A show someone marked stays (as their own record), without being shown as on sale.
 */
export function pruneListings(db: Database = defaultDb, now = Date.now()): number {
  const day = 86_400_000;
  const gone = (
    db
      .query(
        `SELECT e.id FROM live_events e
          WHERE NOT EXISTS (SELECT 1 FROM live_attendance a WHERE a.event_id = e.id)
            AND NOT EXISTS (SELECT 1 FROM live_events m JOIN live_attendance a ON a.event_id = m.id WHERE e.merged_into = m.id)
            AND (e.past_after < ? OR (e.merged_into IS NULL AND NOT EXISTS (SELECT 1 FROM live_listings l WHERE l.event_id = e.id AND l.seen_at > ?)))
          LIMIT 5000`
      )
      .all(now - 30 * day, now - 21 * day) as { id: string }[]
  ).map(r => r.id);
  for (let i = 0; i < gone.length; i += 500) {
    const part = gone.slice(i, i + 500);
    db.transaction(() => {
      for (const table of ['live_listings', 'live_event_artists']) db.prepare(`DELETE FROM ${table} WHERE event_id IN (${placeholders(part.length)})`).run(...part);
      db.prepare(`DELETE FROM live_events WHERE id IN (${placeholders(part.length)}) OR merged_into IN (${placeholders(part.length)})`).run(...part, ...part);
    })();
  }
  return gone.length;
}
