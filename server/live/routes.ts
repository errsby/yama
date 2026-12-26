/**
 * Live HTTP routes, under /api/live. Reading needs no account beyond what the server asks of every reader;
 * marking a show and saving a place need one (needsAccount refuses writes before they get here).
 *
 * A position arrives already rounded to about 5 km by the app, is rounded again here, and is only used to
 * answer: it is never stored, logged or passed on.
 */
import type { Database } from 'bun:sqlite';
import { AccountError, countAttempt } from '../accounts';
import { DEFAULT_USER_ID, db as defaultDb } from '../db';
import { normalizeUsername } from '../../src/services/usernames';
import { isBlockedEitherWay, isOffline } from '../socialSafety';
import { reactionSummaries } from '../socialEverywhere';
import { personById } from '../activity';
import type { RequestUserContext } from '../stores/types';
import { RADIUS_MAX_KM, RADIUS_MIN_KM, isEventId, isTimeZone, roundPosition, type LiveCoverage, type WhenKey } from '../../src/services/live';
import { libraryArtists } from './artists';
import { canSeeShow, setAttendance } from './attendance';
import { nearestPlace, placeById, publicPlace, searchPlaces } from './places';
import { getLivePrefs, setLivePrefs } from './prefs';
import { artistEvents, forYou, friendsEvents, marksOf, oneEvent, searchEvents, suggest, type LiveSearch, type Point } from './query';
import { PRIORITY, areaNeeds, artistNeeds, coverageOf, requestRefresh } from './refresh';
import { liveReady, num, str } from './store';

const WHEN = new Set(['any', 'tonight', 'weekend', 'week', 'month', 'custom']);
const NOT_READY: LiveCoverage = { state: 'stale', updatedAt: null, listings: false, sources: [] };

/** near=lat,lng (rounded again here), or place=<id> from the places list. */
function pointFrom(url: URL, db: Database): Point | null {
  const place = num(url.searchParams.get('place'));
  if (place !== null) {
    const p = placeById(place, db);
    if (!p) throw new AccountError('That place isn’t in the list', 404);
    return { lat: p.lat, lng: p.lng };
  }
  const [lat, lng] = (url.searchParams.get('near') || '').split(',').map(v => num(v));
  if (lat === null || lng === null || lat === undefined || lng === undefined || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return roundPosition(lat, lng);
}

export async function handleLiveRoute(params: { req: Request; url: URL; path: string; method: string; user: RequestUserContext | null; ip: string }, db: Database = defaultDb): Promise<unknown | undefined> {
  const { req, url, path, method, user, ip } = params;
  if (path !== '/api/live' && !path.startsWith('/api/live/')) return undefined;
  const me = user?.authenticated && user.userId !== DEFAULT_USER_ID ? user.userId : null;
  if (!liveReady(db)) {
    if (method === 'GET') return { available: false, coverage: NOT_READY, events: [], total: 0, next: null, genres: [], prefs: getLivePrefs(null, db) };
    throw new AccountError('Live isn’t available on this server yet', 503);
  }
  const q = url.searchParams;
  const flag = (k: string) => q.get(k) === '1' || q.get(k) === 'true';
  /** Looking around may queue fetches, but nobody can make the server ask the sources without end. */
  const allowed = () => {
    try {
      countAttempt(`live-refresh|${me || ip}`, 40);
      return true;
    } catch {
      return false;
    }
  };

  // Search: GET /api/live/events
  if (path === '/api/live/events' && method === 'GET') {
    const at = pointFrom(url, db);
    const radiusKm = Math.min(RADIUS_MAX_KM, Math.max(RADIUS_MIN_KM, num(q.get('radius')) ?? 50));
    const when = str(q.get('when'), 12);
    const sort = str(q.get('sort'), 12);
    const tz = str(q.get('tz'), 60);
    const kind = q.get('kind');
    const search: LiveSearch = {
      q: str(q.get('q'), 120),
      at,
      radiusKm,
      tz: isTimeZone(tz) ? tz : undefined,
      when: WHEN.has(when) ? (when as WhenKey) : undefined,
      from: str(q.get('from'), 10),
      to: str(q.get('to'), 10),
      artist: str(q.get('artist'), 160),
      mbid: str(q.get('mbid'), 36).toLowerCase(),
      venueId: str(q.get('venue'), 40),
      kind: kind === 'festival' || kind === 'concert' ? kind : undefined,
      genre: str(q.get('genre'), 80),
      library: flag('library'),
      friends: flag('friends'),
      onSale: flag('onsale'),
      free: flag('free'),
      sort: sort === 'distance' || sort === 'relevance' ? sort : 'date',
      offset: num(q.get('offset')) ?? 0,
      limit: num(q.get('limit')) ?? 30,
    };
    if ((search.library || search.friends) && !me) throw new AccountError('Sign in to use that filter', 401);
    const result = searchEvents(me, search, db);
    const needs = [...(at ? areaNeeds(at.lat, at.lng, radiusKm, db) : []), ...(search.artist ? artistNeeds(search.artist, search.mbid) : !at && search.q && result.total === 0 ? artistNeeds(search.q) : [])];
    if (!search.offset) requestRefresh(needs, PRIORITY.view, db, allowed);
    return { available: true, ...result, coverage: coverageOf(needs, db) };
  }

  // The Live page in one call: near you, for you, friends, your shows
  if (path === '/api/live' && method === 'GET') {
    const prefs = getLivePrefs(me, db);
    const at = pointFrom(url, db) ?? (prefs.home && !flag('anywhere') ? { lat: prefs.home.lat, lng: prefs.home.lng } : null);
    const radiusKm = Math.min(RADIUS_MAX_KM, Math.max(RADIUS_MIN_KM, num(q.get('radius')) ?? prefs.radiusKm));
    const needs = at ? areaNeeds(at.lat, at.lng, radiusKm, db) : [];
    requestRefresh(needs, PRIORITY.view, db, allowed);
    const suggestions = me ? forYou(me, at, radiusKm, 12, db) : { near: [], away: [] };
    if (me) {
      const top = [...libraryArtists(me, db).values()].sort((a, b) => b.score - a.score).slice(0, 12);
      requestRefresh(top.flatMap(a => artistNeeds(a.name)), PRIORITY.marked, db, allowed);
    }
    const tz = str(q.get('tz'), 60);
    return {
      available: true,
      prefs,
      place: at ? publicPlace(nearestPlace(at.lat, at.lng, db) ?? { id: 0, name: 'Here', region: '', country: '', lat: at.lat, lng: at.lng }) : null,
      nearby: at ? searchEvents(me, { at, radiusKm, limit: 12, tz: isTimeZone(tz) ? tz : undefined }, db) : null,
      forYou: suggestions.near,
      elsewhere: suggestions.away,
      friends: me ? friendsEvents(me, at, 12, db) : [],
      mine: me ? marksOf(me, me, () => true, { limit: 12 }, db).map(m => m.event) : [],
      // Shows you said you'd go to that have been: were you there?
      ask: me ? marksOf(me, me, () => true, { past: true, limit: 20 }, db).filter(m => m.status === 'going' && Date.now() - Date.parse(`${m.event.date}T00:00:00Z`) < 30 * 86_400_000).slice(0, 3).map(m => m.event) : [],
      coverage: coverageOf(needs, db),
    };
  }

  if (path === '/api/live/suggest' && method === 'GET') {
    const text = str(q.get('q'), 80);
    return { places: searchPlaces(text, 6, db).map(publicPlace), ...suggest(text, me, db) };
  }
  // The town a (rounded) position is in, to show and, if wanted, to save
  if (path === '/api/live/place' && method === 'GET') {
    const at = pointFrom(url, db);
    const p = at ? nearestPlace(at.lat, at.lng, db) : null;
    if (!p) throw new AccountError('No town found near there', 404);
    return { place: publicPlace(p) };
  }

  if (path === '/api/live/artist' && method === 'GET') {
    const name = str(q.get('name'), 160);
    const mbid = str(q.get('mbid'), 36).toLowerCase();
    if (!name) throw new AccountError('Which artist?');
    const prefs = getLivePrefs(me, db);
    const at = pointFrom(url, db) ?? prefs.home;
    const needs = artistNeeds(name, mbid);
    requestRefresh(needs, PRIORITY.view, db, allowed);
    return { available: true, ...artistEvents(me, { name, mbid }, at, { limit: Math.min(50, Math.max(1, num(q.get('limit')) ?? 6)) }, db), place: at === prefs.home ? prefs.home : null, coverage: coverageOf(needs, db) };
  }

  if (path === '/api/live/prefs') {
    if (method === 'GET') return { prefs: getLivePrefs(me, db) };
    if ((method === 'PUT' || method === 'PATCH') && me) {
      const body = await req.json().catch(() => ({}));
      return { prefs: setLivePrefs(me, body && typeof body === 'object' ? (body as Record<string, unknown>) : {}, db) };
    }
  }

  if (path === '/api/live/mine' && method === 'GET') {
    if (!me) throw new AccountError('Sign in to see your shows', 401);
    return { upcoming: marksOf(me, me, () => true, { limit: 100 }, db), past: marksOf(me, me, () => true, { past: true, limit: 100 }, db) };
  }

  // Someone's shows, as far as they let the viewer see
  const person = path.match(/^\/api\/live\/people\/([^/]+)$/);
  if (person?.[1] && method === 'GET') {
    const row = db.query("SELECT id FROM users WHERE username = ? AND status = 'active'").get(normalizeUsername(decodeURIComponent(person[1]))) as { id: string } | null;
    if (!row || row.id === DEFAULT_USER_ID || isBlockedEitherWay(me, row.id, db) || (row.id !== me && isOffline(row.id))) throw new AccountError('No one has that username', 404);
    const seen = new Map<unknown, boolean>();
    const visible = (audience: any) => {
      if (!seen.has(audience)) seen.set(audience, canSeeShow(row.id, me, audience, db));
      return seen.get(audience)!;
    };
    // Nothing here says whether anything was held back
    const shape = (m: ReturnType<typeof marksOf>[number]) => ({ event: m.event, status: m.status, company: m.company });
    return { upcoming: marksOf(row.id, me, visible, { limit: 20 }, db).map(shape), past: marksOf(row.id, me, visible, { past: true, limit: 20 }, db).map(shape) };
  }

  const event = path.match(/^\/api\/live\/events\/([^/]+)(\/attendance)?$/);
  if (event?.[1]) {
    const id = event[1];
    if (!isEventId(id)) throw new AccountError('That show isn’t listed any more', 404);
    if (!event[2] && method === 'GET') {
      const prefs = getLivePrefs(me, db);
      const found = oneEvent(id, me, pointFrom(url, db) ?? prefs.home, db);
      if (!found) throw new AccountError('That show isn’t listed any more', 404);
      const people = found.event.people;
      const ids = me && people.length ? (db.query(`SELECT id, username FROM users WHERE username IN (${people.map(() => '?').join(',')})`).all(...people.map(p => p.username)) as { id: string; username: string }[]) : [];
      const targets = ids.map(u => ({ ownerId: u.id, type: 'event' as const, id: found.event.id }));
      if (me && found.event.mine) targets.push({ ownerId: me, type: 'event', id: found.event.id });
      const sums = me ? reactionSummaries(me, targets, db) : new Map();
      const names = new Map(ids.map(u => [u.id, u.username]));
      if (me) names.set(me, (personById(me, db)?.username ?? ''));
      const reactions: Record<string, unknown> = {};
      for (const [key, sum] of sums) reactions[names.get(key.split('|')[0]!) || ''] = sum;
      return { available: true, ...found, reactions };
    }
    if (event[2] && (method === 'PUT' || method === 'PATCH') && me) {
      const body = await req.json().catch(() => ({}));
      const mine = setAttendance(me, id, body && typeof body === 'object' ? (body as Record<string, unknown>) : {}, db);
      return { mine, event: oneEvent(id, me, null, db)?.event ?? null };
    }
    if (event[2] && method === 'DELETE' && me) return { mine: setAttendance(me, id, { status: null }, db), event: oneEvent(id, me, null, db)?.event ?? null };
  }
  return undefined;
}

/** For the account's backup file. */
export function exportLive(userId: string, db: Database = defaultDb): { prefs: unknown; shows: unknown[] } | null {
  if (userId === DEFAULT_USER_ID || !liveReady(db)) return null;
  const rows = [...marksOf(userId, userId, () => true, { limit: 500 }, db), ...marksOf(userId, userId, () => true, { past: true, limit: 500 }, db)];
  return {
    prefs: getLivePrefs(userId, db),
    shows: rows.map(({ event: e, status, rating, note }) => ({ id: e.id, name: e.name, date: e.date, venue: e.venue?.name ?? '', city: e.venue?.city ?? '', status, rating, note })),
  };
}
