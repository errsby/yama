/** Reading shows: search, one show, an artist's dates, the Live home page. Local tables only. */
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultDb } from '../db';
import {
  distanceKm, isLocalDate, wallClock, whenRange,
  type LiveArtist, type LiveEvent, type LivePlace, type LiveStatus, type SaleState, type WhenKey,
} from '../../src/services/live';
import { foldSearch } from '../../src/services/searchText';
import { attendanceFor } from './attendance';
import { identityOf, isSameArtist, libraryArtists, relatedArtists, type LibraryArtist } from './artists';
import { nearestPlace } from './places';
import { providerById } from './providers';
import { artistKey, fixtureSql, placeholders, resolveEventId } from './store';

interface Row {
  id: string;
  kind: 'concert' | 'festival';
  name: string;
  status: LiveStatus;
  local_date: string;
  end_date: string | null;
  local_time: string | null;
  previous_date: string | null;
  tz: string;
  starts_at: number;
  past_after: number;
  venue_id: string | null;
  lat: number | null;
  lng: number | null;
  genre: string;
  image_url: string;
  price_min: number | null;
  price_max: number | null;
  currency: string;
  on_sale_at: number | null;
  sale_state: SaleState;
  fixture: number;
}
const COLS = 'e.id, e.kind, e.name, e.status, e.local_date, e.end_date, e.local_time, e.previous_date, e.tz, e.starts_at, e.past_after, e.venue_id, e.lat, e.lng, e.genre, e.image_url, e.price_min, e.price_max, e.currency, e.on_sale_at, e.sale_state, e.fixture';

export interface Point {
  lat: number;
  lng: number;
}
const signedIn = (id: string | null | undefined): id is string => Boolean(id) && id !== DEFAULT_USER_ID;
const kmFrom = (at: Point | null, e: { lat: number | null; lng: number | null }) => (at && e.lat !== null && e.lng !== null ? distanceKm(at.lat, at.lng, e.lat, e.lng) : null);
const roundKm = (km: number | null) => (km === null ? null : Math.round(km));

/** Rows as the apps get them, with the viewer's own mark and the people they may see. */
export function hydrate(rows: Row[], viewerId: string | null, at: Point | null, opts: { everyone?: boolean; reasons?: Map<string, string> } = {}, db: Database = defaultDb): LiveEvent[] {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const marks = placeholders(ids.length);
  const artists = new Map<string, (LiveArtist & { name_key: string })[]>();
  for (const a of db.query(`SELECT event_id, name, name_key, mbid, headliner, image_url FROM live_event_artists WHERE event_id IN (${marks}) ORDER BY event_id, position`).all(...ids) as any[]) {
    const list = artists.get(a.event_id) ?? [];
    list.push({ name: a.name, name_key: a.name_key, mbid: a.mbid, headliner: Boolean(a.headliner), image: a.image_url });
    artists.set(a.event_id, list);
  }
  const venueIds = [...new Set(rows.map(r => r.venue_id).filter((v): v is string => Boolean(v)))];
  const venues = new Map((venueIds.length ? (db.query(`SELECT id, name, address, city, region, country, lat, lng FROM live_venues WHERE id IN (${placeholders(venueIds.length)})`).all(...venueIds) as any[]) : []).map(v => [v.id, v]));
  const listings = new Map<string, { provider: string; url: string }[]>();
  for (const l of db.query(`SELECT event_id, provider, url FROM live_listings WHERE event_id IN (${marks})`).all(...ids) as any[]) listings.set(l.event_id, [...(listings.get(l.event_id) ?? []), l]);
  const people = attendanceFor(viewerId, ids, { everyone: opts.everyone }, db);
  const library = signedIn(viewerId) ? libraryArtists(viewerId, db) : null;
  const now = Date.now();
  return rows.map(r => {
    const sources = (listings.get(r.id) ?? [])
      .map(l => ({ provider: l.provider, label: providerById(l.provider)?.label ?? l.provider, url: l.url, rank: providerById(l.provider)?.priority ?? 9 }))
      .sort((a, b) => a.rank - b.rank)
      .filter((l, i, all) => all.findIndex(x => x.provider === l.provider) === i);
    const past = r.past_after <= now;
    const ticket = sources.find(s => s.provider !== 'musicbrainz' && s.url);
    const social = people.get(r.id)!;
    return {
      id: r.id,
      kind: r.kind,
      name: r.name,
      status: r.status,
      date: r.local_date,
      endDate: r.end_date,
      time: r.local_time,
      previousDate: r.previous_date,
      tz: r.tz,
      startsAt: r.local_time ? r.starts_at : null,
      past,
      venue: r.venue_id ? venues.get(r.venue_id) ?? null : null,
      genre: r.genre,
      image: r.image_url,
      price: r.price_min !== null && r.price_max !== null ? { min: r.price_min, max: r.price_max, currency: r.currency } : null,
      sale: past || r.status === 'cancelled' ? '' : r.sale_state,
      onSaleAt: r.on_sale_at,
      artists: (artists.get(r.id) ?? []).map(({ name_key, ...a }) => {
        const mine = library?.get(name_key);
        return { ...a, image: a.image || identityOf(a.name).image, ...(mine && isSameArtist({ name_key, mbid: a.mbid }, mine.name) ? { inLibrary: true } : {}) };
      }),
      distanceKm: roundKm(kmFrom(at, r)),
      ticketUrl: past || r.status === 'cancelled' ? '' : ticket?.url ?? '',
      sources: sources.map(({ provider, label, url }) => ({ provider, label, url })),
      reason: opts.reasons?.get(r.id) ?? '',
      mine: social.mine,
      people: social.people,
      ...(r.fixture ? { example: true } : {}),
    };
  });
}

export interface LiveSearch {
  q?: string;
  at?: Point | null;
  radiusKm?: number;
  tz?: string;
  when?: WhenKey;
  from?: string;
  to?: string;
  artist?: string;
  mbid?: string;
  venueId?: string;
  kind?: 'concert' | 'festival';
  genre?: string;
  library?: boolean;
  friends?: boolean;
  onSale?: boolean;
  free?: boolean;
  sort?: 'date' | 'distance' | 'relevance';
  offset?: number;
  limit?: number;
}

const MAX_ROWS = 8000;

/** SQL for a box around a point, wide enough for the radius anywhere, across the date line too. */
function boxSql(at: Point, radiusKm: number): { sql: string; args: number[] } {
  const dLat = radiusKm / 110.5;
  const dLng = radiusKm / (111.3 * Math.max(0.02, Math.cos((Math.min(89, Math.abs(at.lat) + dLat) * Math.PI) / 180)));
  const lat = 'e.lat BETWEEN ? AND ?';
  const args = [at.lat - dLat, at.lat + dLat];
  if (dLng >= 180) return { sql: lat, args };
  const [west, east] = [at.lng - dLng, at.lng + dLng];
  if (west < -180) return { sql: `${lat} AND (e.lng >= ? OR e.lng <= ?)`, args: [...args, west + 360, east] };
  if (east > 180) return { sql: `${lat} AND (e.lng >= ? OR e.lng <= ?)`, args: [...args, west, east - 360] };
  return { sql: `${lat} AND e.lng BETWEEN ? AND ?`, args: [...args, west, east] };
}

/** The artists of these shows that the viewer's library means, best first, with the reason. */
function libraryHits(rows: { id: string }[], library: Map<string, { name: string; score: number; reason: string }>, db: Database): Map<string, { score: number; reason: string; key: string }> {
  const out = new Map<string, { score: number; reason: string; key: string }>();
  for (let i = 0; i < rows.length; i += 800) {
    const part = rows.slice(i, i + 800).map(r => r.id);
    for (const a of db.query(`SELECT event_id, name_key, mbid, headliner FROM live_event_artists WHERE event_id IN (${placeholders(part.length)})`).all(...part) as { event_id: string; name_key: string; mbid: string; headliner: number }[]) {
      const mine = library.get(a.name_key);
      if (!mine || !isSameArtist(a, mine.name)) continue;
      const score = mine.score * (a.headliner ? 1 : 0.7);
      if ((out.get(a.event_id)?.score ?? 0) < score) out.set(a.event_id, { score, reason: mine.reason, key: a.name_key });
    }
  }
  return out;
}

/** "Today" where the search is, so "tonight" in Tokyo is Tokyo's night. */
export function todayAt(at: Point | null | undefined, tz: string | undefined, now = Date.now(), db: Database = defaultDb): string {
  return wallClock(now, (at && nearestPlace(at.lat, at.lng, db)?.tz) || tz || 'UTC').date;
}

export function searchEvents(viewerId: string | null, s: LiveSearch, db: Database = defaultDb, now = Date.now()): { events: LiveEvent[]; total: number; next: number | null; genres: string[] } {
  const at = s.at ?? null;
  const radius = s.radiusKm ?? 50;
  const today = todayAt(at, s.tz, now, db);
  const range = s.when && s.when !== 'custom' ? whenRange(s.when, today) : { from: isLocalDate(s.from) ? s.from : '', to: isLocalDate(s.to) ? s.to : null };
  const where = ['e.merged_into IS NULL', fixtureSql(), 'e.past_after > ?'];
  const args: (string | number)[] = [now];
  // A festival that began yesterday is still on today
  if (range.from) (where.push('COALESCE(e.end_date, e.local_date) >= ?'), args.push(range.from));
  if (range.to) (where.push('e.local_date <= ?'), args.push(range.to));
  if (at) {
    const box = boxSql(at, radius);
    where.push(box.sql);
    args.push(...box.args);
  }
  if (s.venueId) (where.push('e.venue_id = ?'), args.push(s.venueId));
  if (s.kind) (where.push('e.kind = ?'), args.push(s.kind));
  if (s.onSale) where.push("e.sale_state IN ('onsale', 'free') AND e.status <> 'cancelled'");
  if (s.free) where.push("e.sale_state = 'free'");
  for (const w of foldSearch(s.q || '').split(' ').filter(Boolean).slice(0, 8)) (where.push("e.hay LIKE ? ESCAPE '\\'"), args.push(`% ${w}%`));
  if (s.artist || s.mbid) {
    where.push('EXISTS (SELECT 1 FROM live_event_artists a WHERE a.event_id = e.id AND (a.name_key = ? OR (? <> \'\' AND a.mbid = ?)))');
    args.push(artistKey(s.artist || '') || '\u0000', s.mbid || '', s.mbid || '');
  }
  let rows = db.query(`SELECT ${COLS} FROM live_events e WHERE ${where.join(' AND ')} ORDER BY e.local_date, e.starts_at, e.id LIMIT ${MAX_ROWS}`).all(...args) as Row[];
  if (at) rows = rows.filter(r => (kmFrom(at, r) ?? Infinity) <= radius);
  if (s.artist) {
    const name = s.artist;
    const bill = db.query('SELECT name_key, mbid FROM live_event_artists WHERE event_id = ?');
    rows = rows.filter(r => (bill.all(r.id) as { name_key: string; mbid: string }[]).some(a => isSameArtist(a, name, s.mbid)));
  }
  // The genres there are to choose from here, before one is chosen
  const count = new Map<string, number>();
  for (const r of rows) if (r.genre) count.set(r.genre, (count.get(r.genre) || 0) + 1);
  const genres = [...count].sort((a, b) => b[1] - a[1]).slice(0, 24).map(([g]) => g).sort();
  if (s.genre) rows = rows.filter(r => r.genre === s.genre);

  const library = signedIn(viewerId) && (s.library || s.sort === 'relevance') ? libraryArtists(viewerId, db) : null;
  const hits = library ? libraryHits(rows, library, db) : new Map<string, { score: number; reason: string; key: string }>();
  if (s.library) rows = rows.filter(r => hits.has(r.id));
  if (s.friends) {
    const marked = signedIn(viewerId)
      ? new Set((db.query('SELECT DISTINCT a.event_id FROM live_attendance a JOIN follows f ON f.follower_id = ? AND f.followee_id = a.user_id').all(viewerId) as { event_id: string }[]).map(r => r.event_id))
      : new Set<string>();
    rows = rows.filter(r => marked.has(r.id));
    const seen = attendanceFor(viewerId, rows.map(r => r.id), {}, db);
    rows = rows.filter(r => seen.get(r.id)!.people.length > 0);
  }
  if (s.sort === 'distance' && at) rows.sort((a, b) => kmFrom(at, a)! - kmFrom(at, b)! || a.starts_at - b.starts_at);
  else if (s.sort === 'relevance') {
    const q = foldSearch(s.q || '');
    const rank = new Map(rows.map(r => {
      const title = foldSearch(r.name);
      const text = q ? (title === q ? 12 : title.startsWith(q) ? 8 : title.includes(q) ? 4 : 0) : 0;
      const km = kmFrom(at, r);
      const soon = Math.max(0, r.starts_at - now) / 86_400_000;
      return [r.id, (hits.get(r.id)?.score ?? 0) + text - (km === null ? 0 : km / 60) - Math.log2(1 + soon / 14)] as const;
    }));
    rows.sort((a, b) => rank.get(b.id)! - rank.get(a.id)! || a.starts_at - b.starts_at);
  }
  const offset = Math.max(0, Math.floor(s.offset || 0));
  const limit = Math.min(60, Math.max(1, Math.floor(s.limit || 30)));
  const page = rows.slice(offset, offset + limit);
  return {
    events: hydrate(page, viewerId, at, { reasons: s.library ? new Map([...hits].map(([id, h]) => [id, h.reason])) : undefined }, db),
    total: rows.length,
    next: offset + limit < rows.length ? offset + limit : null,
    genres,
  };
}

const oneRow = (id: string, db: Database) => db.query(`SELECT ${COLS} FROM live_events e WHERE e.id = ? AND ${fixtureSql()}`).get(id) as Row | null;

/** Reads shows by id, in the order given (Inbox, activity feed, profile). */
export function eventsById(ids: string[], viewerId: string | null, db: Database = defaultDb): Map<string, LiveEvent> {
  const real = new Map(ids.map(id => [id, resolveEventId(id, db)] as const));
  const want = [...new Set([...real.values()].filter((v): v is string => v !== null))].slice(0, 200);
  if (!want.length) return new Map();
  const rows = db.query(`SELECT ${COLS} FROM live_events e WHERE e.id IN (${placeholders(want.length)}) AND ${fixtureSql()}`).all(...want) as Row[];
  const byId = new Map(hydrate(rows, viewerId, null, {}, db).map(e => [e.id, e]));
  const out = new Map<string, LiveEvent>();
  for (const [asked, id] of real) {
    const e = id ? byId.get(id) : undefined;
    if (e) out.set(asked, e);
  }
  return out;
}

/** An artist's upcoming dates: nearest first when we know where from, else soonest first. */
export function artistEvents(viewerId: string | null, who: { name: string; mbid?: string }, at: Point | null, opts: { limit?: number; except?: string } = {}, db: Database = defaultDb, now = Date.now()): { events: LiveEvent[]; total: number } {
  const key = artistKey(who.name);
  if (!key && !who.mbid) return { events: [], total: 0 };
  const rows = (
    db
      .query(
        `SELECT ${COLS}, a.name_key, a.mbid AS artist_mbid FROM live_event_artists a JOIN live_events e ON e.id = a.event_id
          WHERE (a.name_key = ? OR (? <> '' AND a.mbid = ?)) AND e.merged_into IS NULL AND e.past_after > ? AND e.id <> ? AND ${fixtureSql()} ORDER BY e.starts_at LIMIT 400`
      )
      .all(key || '\u0000', who.mbid || '', who.mbid || '', now, opts.except || '') as (Row & { name_key: string; artist_mbid: string })[]
  ).filter((r, i, all) => all.findIndex(x => x.id === r.id) === i && isSameArtist({ name_key: r.name_key, mbid: r.artist_mbid }, who.name, who.mbid));
  if (at) rows.sort((a, b) => (kmFrom(at, a) ?? Infinity) - (kmFrom(at, b) ?? Infinity) || a.starts_at - b.starts_at);
  return { events: hydrate(rows.slice(0, opts.limit ?? 6), viewerId, at, {}, db), total: rows.length };
}

export function oneEvent(rawId: string, viewerId: string | null, at: Point | null, db: Database = defaultDb): { event: LiveEvent; more: LiveEvent[] } | null {
  const id = resolveEventId(rawId, db);
  const row = id ? oneRow(id, db) : null;
  if (!row) return null;
  const event = hydrate([row], viewerId, at, { everyone: true }, db)[0]!;
  const lead = event.artists.find(a => a.headliner);
  const more = event.kind === 'concert' && lead ? artistEvents(viewerId, { name: lead.name, mbid: lead.mbid }, null, { limit: 12, except: row.id }, db).events : [];
  return { event, more };
}

/**
 * Suggestions: every upcoming show by an artist in the library, ranked by how much they matter there, then
 * by how near and how soon. `near` holds the ones within the radius, `away` the rest. Related artists fill in
 * only when there is little else, and say so.
 */
export function forYou(viewerId: string, at: Point | null, radiusKm: number, limit = 12, db: Database = defaultDb, now = Date.now()): { near: LiveEvent[]; away: LiveEvent[] } {
  const library = libraryArtists(viewerId, db);
  const find = (names: Map<string, { name: string; score: number; reason: string }>) => {
    if (!names.size) return [];
    const rows = db
      .query(
        `SELECT DISTINCT ${COLS} FROM live_event_artists a JOIN live_events e ON e.id = a.event_id
          WHERE a.name_key IN (SELECT value FROM json_each(?)) AND e.merged_into IS NULL AND e.past_after > ? AND e.status <> 'cancelled' AND ${fixtureSql()}
            AND NOT EXISTS (SELECT 1 FROM live_attendance m WHERE m.user_id = ? AND m.event_id = e.id) ORDER BY e.starts_at LIMIT 3000`
      )
      .all(JSON.stringify([...names.keys()]), now, viewerId) as Row[];
    const hits = libraryHits(rows, names, db);
    return rows
      .filter(r => hits.has(r.id))
      .map(r => {
        const h = hits.get(r.id)!;
        const km = kmFrom(at, r);
        const soon = Math.max(0, r.starts_at - now) / 86_400_000;
        return { r, h, km, rank: h.score - (km === null ? 0 : Math.min(6, km / 400)) - Math.log2(1 + soon / 30) * 0.6 };
      })
      .sort((a, b) => b.rank - a.rank);
  };
  // One show each before a second by the same artist, so a long tour doesn't fill the page
  const spread = <T extends { h: { key: string } }>(list: T[]): T[] => {
    const n = new Map<string, number>();
    return list.map((x, i) => ({ x, i, round: (n.set(x.h.key, (n.get(x.h.key) ?? -1) + 1), n.get(x.h.key)!) })).sort((a, b) => a.round - b.round || a.i - b.i).map(o => o.x);
  };
  const direct = find(library as Map<string, LibraryArtist>);
  const isNear = (x: { km: number | null }) => at !== null && x.km !== null && x.km <= radiusKm;
  const near = spread(direct.filter(isNear)).slice(0, limit);
  const away = spread(direct.filter(x => !isNear(x))).slice(0, limit);
  if (near.length < 6 && at) {
    const related = new Map([...relatedArtists(library)].map(([k, v]) => [k, { name: v.name, score: v.score * 0.4, reason: `Related to ${v.via}, in your library` }]));
    near.push(...spread(find(related).filter(isNear)).filter(x => !near.some(n => n.r.id === x.r.id)).slice(0, limit - near.length));
  }
  const reasons = new Map([...near, ...away].map(x => [x.r.id, x.h.reason]));
  const out = (list: typeof near) => hydrate(list.map(x => x.r), viewerId, at, { reasons }, db);
  return { near: out(near), away: out(away) };
}

/** Shows people you follow marked and let you see, soonest first. */
export function friendsEvents(viewerId: string, at: Point | null, limit = 20, db: Database = defaultDb, now = Date.now()): LiveEvent[] {
  const rows = db
    .query(
      `SELECT DISTINCT ${COLS} FROM live_attendance a JOIN follows f ON f.follower_id = ? AND f.followee_id = a.user_id JOIN live_events e ON e.id = a.event_id
        WHERE e.past_after > ? AND e.merged_into IS NULL AND a.status IN ('interested', 'going') AND ${fixtureSql()} ORDER BY e.starts_at LIMIT 300`
    )
    .all(viewerId, now) as Row[];
  return hydrate(rows, viewerId, at, {}, db).filter(e => e.people.length > 0).slice(0, limit);
}

/** Someone's own marks: upcoming soonest first, then what they went to, latest first. */
export function marksOf(ownerId: string, viewerId: string | null, visible: (audience: any) => boolean, opts: { past?: boolean; limit?: number } = {}, db: Database = defaultDb, now = Date.now()) {
  const own = ownerId === viewerId;
  const rows = db
    .query(
      `SELECT ${COLS}, a.status AS mark, a.audience, a.rating, a.note, a.company FROM live_attendance a JOIN live_events e ON e.id = a.event_id
        WHERE a.user_id = ? AND ${opts.past ? 'e.past_after <= ?' : 'e.past_after > ?'} AND ${fixtureSql()} ORDER BY e.starts_at ${opts.past ? 'DESC' : 'ASC'} LIMIT 500`
    )
    .all(ownerId, now) as (Row & { mark: string; audience: any; rating: number | null; note: string; company: number })[];
  // Marks never answered after the show ("were you there?") are the owner's own to see
  const shown = rows.filter(r => visible(r.audience) && (own || !opts.past || r.mark === 'went')).slice(0, opts.limit ?? 50);
  const events = hydrate(shown, viewerId, null, {}, db);
  return shown.map((r, i) => ({ event: events[i]!, status: r.mark, rating: r.rating, note: r.note, company: Boolean(r.company) }));
}

/** Live's own names for "type to find": upcoming artists, venues and festivals. */
export function suggest(raw: string, viewerId: string | null, db: Database = defaultDb, now = Date.now()) {
  const q = foldSearch(raw);
  if (q.length < 2) return { artists: [], venues: [], festivals: [] };
  const end = `${q}\uffff`;
  const key = artistKey(raw);
  const upcoming = `e.merged_into IS NULL AND e.past_after > ${now} AND ${fixtureSql()}`;
  const artists = db
    .query(
      `SELECT a.name, a.mbid, COUNT(DISTINCT e.id) AS shows FROM live_event_artists a JOIN live_events e ON e.id = a.event_id AND ${upcoming}
        WHERE a.name_key >= ? AND a.name_key < ? GROUP BY a.name_key, a.mbid ORDER BY a.name_key = ? DESC, shows DESC LIMIT 5`
    )
    .all(key || q, `${key || q}\uffff`, key) as { name: string; mbid: string; shows: number }[];
  if (signedIn(viewerId)) {
    for (const a of [...libraryArtists(viewerId, db).values()].filter(a => a.key.startsWith(key || q)).sort((x, y) => y.score - x.score).slice(0, 3)) {
      if (!artists.some(x => artistKey(x.name) === a.key)) artists.push({ name: a.name, mbid: '', shows: 0 });
    }
  }
  const venues = db
    .query(`SELECT v.id, v.name, v.city, v.country, COUNT(*) AS shows FROM live_venues v JOIN live_events e ON e.venue_id = v.id AND ${upcoming} WHERE v.name_key >= ? AND v.name_key < ? GROUP BY v.id ORDER BY shows DESC LIMIT 4`)
    .all(q, end) as { id: string; name: string; city: string; country: string; shows: number }[];
  const festivals = db
    .query(`SELECT e.id, e.name, e.local_date AS date FROM live_events e WHERE e.kind = 'festival' AND ${upcoming} AND e.hay LIKE ? ESCAPE '\\' ORDER BY e.starts_at LIMIT 4`)
    .all(`% ${q.replace(/[\\%_]/g, '')}%`) as { id: string; name: string; date: string }[];
  return { artists: artists.slice(0, 6), venues, festivals };
}
