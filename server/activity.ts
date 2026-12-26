/**
 * Social phase 2: the Activity feed and friends' ratings. No HTTP here; routes are in socialRoutes.ts.
 *
 * activity_events is append-only: the rating, Standout, crate and note routes add a row, nothing edits
 * or deletes one. Privacy is applied when the feed is read (visibility.activity plus the item's own
 * setting, and blocks), so changing a setting later hides older activity too.
 */
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultDb } from './db';
import { isBlockedEitherWay, isOffline } from './socialSafety';
import { visibilityFor } from './social';
import { matchKey, primaryArtistKey, usableId } from '../src/services/matchKeys';
import type { ReactionSummary } from '../src/services/socialEverywhere';
import { liveTitle, type AttendanceStatus, type LiveEvent } from '../src/services/live';
import { attendanceOf, canSeeShow } from './live/attendance';
import { eventsById } from './live/query';
import { liveReady } from './live/store';

const newId = () => `act_${Date.now().toString(36)}${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
const nowIso = () => new Date().toISOString();

export type ActivityKind = 'rated' | 'standout' | 'crate' | 'note' | 'follow' | 'show';
type SubjectType = 'album' | 'artist' | 'track' | 'crate' | 'user' | 'event';

/** What each kind needs the viewer to be allowed to see, besides `activity`. */
const KIND_ITEM: Record<ActivityKind, 'ratings' | 'crates' | 'notes' | 'profile'> = {
  rated: 'ratings',
  standout: 'ratings',
  crate: 'crates',
  note: 'notes',
  follow: 'profile',
  // Shows have an audience of their own, checked for each one below
  show: 'profile',
};

/** Repeats of the same thing within this window (a slider drag, retyped notes) add no new row. */
const REPEAT_WINDOW_MS = 10 * 60 * 1000;

export function recordActivity(
  userId: string,
  kind: ActivityKind,
  subjectType: SubjectType,
  subjectId: string,
  data: Record<string, unknown>,
  db: Database = defaultDb
): void {
  if (!userId || userId === DEFAULT_USER_ID || !subjectId) return;
  try {
    const last = db
      .query('SELECT created_at FROM activity_events WHERE user_id = ? AND kind = ? AND subject_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(userId, kind, subjectId) as { created_at: string } | null;
    if (last && Date.now() - Date.parse(last.created_at) < REPEAT_WINDOW_MS) return;
    db.prepare('INSERT INTO activity_events (id, user_id, kind, subject_type, subject_id, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      newId(),
      userId,
      kind,
      subjectType,
      subjectId,
      JSON.stringify(data),
      nowIso()
    );
  } catch (err) {
    // Activity is a side effect: it must never break the save it follows
    console.warn('[activity] not recorded:', err instanceof Error ? err.message : err);
  }
}

const isRatedValue = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const noteSnippet = (s: unknown) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 240);

interface NodeBefore {
  id: string;
  type: string;
  name: string;
  rating: number | null;
  review_notes: string | null;
  cover_url: string | null;
  parent_id: string | null;
  system_key: string | null;
}

/** A node as it is before an edit, for recordNodeEdit. */
export function nodeBeforeEdit(id: string, userId: string, db: Database = defaultDb): NodeBefore | null {
  return db
    .query('SELECT id, type, name, rating, review_notes, cover_url, parent_id, system_key FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, userId) as NodeBefore | null;
}

/** The artist of an album node: its parent Artist, else its first track's artist. */
export function albumArtist(node: { id: string; parent_id: string | null }, db: Database): string {
  if (node.parent_id) {
    const p = db.query("SELECT name FROM nodes WHERE id = ? AND type = 'Artist'").get(node.parent_id) as { name: string } | null;
    if (p) return p.name;
  }
  const t = db.query('SELECT artist FROM tracks WHERE node_id = ? AND deleted_at IS NULL ORDER BY sort_order LIMIT 1').get(node.id) as {
    artist: string;
  } | null;
  return t?.artist || '';
}

/** After PATCH /api/nodes/:id: a new rating or note on an album or artist. */
export function recordNodeEdit(userId: string, before: NodeBefore | null, body: Record<string, unknown>, db: Database = defaultDb): void {
  if (!before || before.system_key) return;
  const type = before.type === 'Album' ? 'album' : before.type === 'Artist' ? 'artist' : null;
  if (!type) return;
  const base = () => ({
    name: typeof body.name === 'string' && body.name ? body.name : before.name,
    artist: type === 'album' ? albumArtist(before, db) : '',
    cover: before.cover_url || '',
  });
  if (body.rating !== undefined && isRatedValue(body.rating) && body.rating !== before.rating) {
    recordActivity(userId, 'rated', type, before.id, { ...base(), rating: body.rating }, db);
  }
  if (typeof body.review_notes === 'string' && noteSnippet(body.review_notes) && noteSnippet(body.review_notes) !== noteSnippet(before.review_notes)) {
    recordActivity(userId, 'note', type, before.id, { ...base(), note: noteSnippet(body.review_notes) }, db);
  }
}

interface TrackBefore {
  id: number;
  node_id: string;
  t: string;
  a: string;
  al: string;
  mb: string;
  isrc: string;
  cover_url?: string;
  rating?: number | null;
  is_pick?: boolean;
  review_notes?: string;
}

/** After a track's rating, Standout or note changed (PATCH /api/tracks/:id and batch review). */
export function recordTrackEdit(userId: string, before: TrackBefore | null, body: Record<string, unknown>, db: Database = defaultDb): void {
  if (!before) return;
  const sys = db.query('SELECT system_key, cover_url FROM nodes WHERE id = ?').get(before.node_id) as { system_key: string | null; cover_url: string | null } | null;
  // Recently Played rows are a log of plays, not your library
  if (sys?.system_key) return;
  // Most tracks keep no cover of their own: their album's is theirs
  const albumCover = sys?.cover_url || '';
  const data = () => ({
    name: typeof body.t === 'string' && body.t ? body.t : before.t,
    artist: before.a,
    album: before.al,
    cover: before.cover_url || albumCover,
    isrc: usableId(before.isrc),
    mbid: usableId(before.mb),
  });
  const id = String(before.id);
  if (body.is_pick !== undefined && Boolean(body.is_pick) && !before.is_pick) {
    recordActivity(userId, 'standout', 'track', id, data(), db);
  }
  if (body.rating !== undefined && isRatedValue(body.rating) && body.rating !== before.rating) {
    recordActivity(userId, 'rated', 'track', id, { ...data(), rating: body.rating }, db);
  }
  if (typeof body.review_notes === 'string' && noteSnippet(body.review_notes) && noteSnippet(body.review_notes) !== noteSnippet(before.review_notes)) {
    recordActivity(userId, 'note', 'track', id, { ...data(), note: noteSnippet(body.review_notes) }, db);
  }
}

/** Crates: folders and playlists you make (albums and artists come in with imports, so they don't count). */
const CRATE_TYPES = new Set(['Folder', 'Playlist']);
export function recordCrateCreated(userId: string, node: { id: string; type: string; name: string; cover_url?: string | null }, db: Database = defaultDb): void {
  if (!CRATE_TYPES.has(node.type)) return;
  recordActivity(userId, 'crate', 'crate', node.id, { name: node.name, cover: node.cover_url || '', type: node.type }, db);
}

export function recordFollow(userId: string, targetId: string, db: Database = defaultDb): void {
  recordActivity(userId, 'follow', 'user', targetId, {}, db);
}

// ---------------------------------------------------------------------------
// Who the viewer follows, and what each of them lets the viewer see
// ---------------------------------------------------------------------------

export interface Person {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string;
}

const PERSON_SELECT = "SELECT u.id, u.username, u.display_name AS displayName, COALESCE(u.avatar_url, '') AS avatarUrl FROM users u";

function followedPeople(viewerId: string, db: Database): Person[] {
  return db
    .query(
      `${PERSON_SELECT} JOIN follows f ON f.followee_id = u.id
        WHERE f.follower_id = ? AND u.status = 'active' AND u.username IS NOT NULL AND u.id <> ?`
    )
    .all(viewerId, DEFAULT_USER_ID) as Person[];
}

export function personById(id: string, db: Database): Person | null {
  return db.query(`${PERSON_SELECT} WHERE u.id = ? AND u.status = 'active'`).get(id) as Person | null;
}

export type Visibility = ReturnType<typeof visibilityFor>;

/** People you follow, with what each lets you see; anyone blocked either way is left out. */
export function visibleFollowed(viewerId: string, db: Database): { person: Person; vis: Visibility }[] {
  // An offline account follows no one, as far as anything social is concerned
  if (isOffline(viewerId)) return [];
  return followedPeople(viewerId, db)
    .filter(p => !isBlockedEitherWay(viewerId, p.id, db))
    .map(p => ({ person: p, vis: visibilityFor(p.id, viewerId, db) }));
}

export const publicPerson = (p: Person) => ({ username: p.username, displayName: p.displayName || p.username, avatarUrl: p.avatarUrl });

// ---------------------------------------------------------------------------
// Friends' ratings
// ---------------------------------------------------------------------------

export interface RatingQuery {
  kind: 'album' | 'artist' | 'track';
  name: string;
  artist?: string;
  isrc?: string;
  mbid?: string;
  /** Album pages: ISRCs / MBIDs / deezer-<id> of its tracks, to match an album under another name. */
  keys?: string[];
}

export interface FriendRating {
  username: string;
  displayName: string;
  avatarUrl: string;
  rating: number | null;
  isPick: boolean;
  /** Album: Standouts they marked on it. */
  standouts: number;
  /** Album with no rating of its own: the average of their track ratings. Artist with none: the average of what they rated by them. */
  fromTracks: boolean;
  ratedAt: string | null;
  /** Their own row the rating is on (for reactions); absent when it is an average of other things. */
  target?: { type: 'album' | 'artist' | 'track'; id: string };
  /** Artist pages: what else they rated by this artist (albums and tracks), best first. */
  works?: FriendWorks;
}

export interface FriendWorks {
  albums: number;
  tracks: number;
  standouts: number;
  /** Average of their album ratings (or of their track ratings when they rated no album). */
  avg: number | null;
  items: { kind: 'album' | 'track'; name: string; album: string; rating: number | null; isPick: boolean }[];
}

const WORK_ITEMS = 12;

/** Albums and tracks each followed person rated by one artist, matched on the artist's name. */
function worksByArtist(ids: string[], nameKey: string, name: string, db: Database): Map<string, FriendWorks> {
  const out = new Map<string, FriendWorks>();
  if (!nameKey || ids.length === 0) return out;
  const pattern = firstWordPattern(name);
  const albums = db
    .query(
      `SELECT * FROM (
         SELECT n.user_id, n.name, n.rating, COALESCE(p.name, (SELECT t.artist FROM tracks t WHERE t.node_id = n.id AND t.deleted_at IS NULL ORDER BY t.sort_order LIMIT 1), '') AS artist
           FROM nodes n LEFT JOIN nodes p ON p.id = n.parent_id AND p.type = 'Artist'
          WHERE n.user_id IN (${placeholders(ids.length)}) AND n.type = 'Album' AND n.deleted_at IS NULL AND n.rating IS NOT NULL
       ) WHERE lower(artist) LIKE ? ESCAPE '\\'`
    )
    .all(...ids, pattern) as { user_id: string; name: string; rating: number; artist: string }[];
  const tracks = db
    .query(
      `SELECT user_id, title, artist, album, rating, is_pick FROM tracks
        WHERE user_id IN (${placeholders(ids.length)}) AND deleted_at IS NULL AND (rating IS NOT NULL OR is_pick = 1)
          AND lower(artist) LIKE ? ESCAPE '\\'`
    )
    .all(...ids, pattern) as { user_id: string; title: string; artist: string; album: string; rating: number | null; is_pick: number }[];
  const get = (id: string): FriendWorks => {
    let w = out.get(id);
    if (!w) out.set(id, (w = { albums: 0, tracks: 0, standouts: 0, avg: null, items: [] }));
    return w;
  };
  const albumSum = new Map<string, number>();
  const trackSum = new Map<string, { sum: number; n: number }>();
  for (const a of albums) {
    if (primaryArtistKey(a.artist) !== nameKey) continue;
    const w = get(a.user_id);
    w.albums += 1;
    albumSum.set(a.user_id, (albumSum.get(a.user_id) || 0) + a.rating);
    w.items.push({ kind: 'album', name: a.name, album: '', rating: a.rating, isPick: false });
  }
  for (const t of tracks) {
    if (primaryArtistKey(t.artist) !== nameKey) continue;
    const w = get(t.user_id);
    w.tracks += 1;
    if (t.is_pick) w.standouts += 1;
    if (t.rating !== null) {
      const s = trackSum.get(t.user_id) || { sum: 0, n: 0 };
      trackSum.set(t.user_id, { sum: s.sum + t.rating, n: s.n + 1 });
    }
    w.items.push({ kind: 'track', name: t.title, album: t.album || '', rating: t.rating, isPick: Boolean(t.is_pick) });
  }
  for (const [id, w] of out) {
    const ts = trackSum.get(id);
    w.avg = w.albums ? (albumSum.get(id) || 0) / w.albums : ts && ts.n ? ts.sum / ts.n : null;
    w.items.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || Number(b.isPick) - Number(a.isPick) || (a.kind === b.kind ? 0 : a.kind === 'album' ? -1 : 1));
    w.items = w.items.slice(0, WORK_ITEMS);
  }
  return out;
}

const likeEscape = (s: string) => s.replace(/[\\%_]/g, m => `\\${m}`);
/** A loose SQL prefilter on a name: its first word. matchKey then decides. */
export const firstWordPattern = (name: string) => {
  const w = matchKey(name).split(' ')[0] || '';
  return w ? `%${likeEscape(w)}%` : '%';
};
export const placeholders = (n: number) => Array(n).fill('?').join(',');

export function friendsRatings(viewerId: string, q: RatingQuery, db: Database = defaultDb): { people: FriendRating[]; count: number; avg: number | null } {
  const empty = { people: [], count: 0, avg: null };
  if (!viewerId || viewerId === DEFAULT_USER_ID) return empty;
  const name = String(q.name || '').slice(0, 300);
  const nameKey = matchKey(name);
  const artistKey = primaryArtistKey(q.artist);
  if (!nameKey && !usableId(q.isrc) && !usableId(q.mbid)) return empty;
  const owners = visibleFollowed(viewerId, db).filter(o => o.vis.ratings);
  if (owners.length === 0) return empty;
  const byId = new Map(owners.map(o => [o.person.id, o.person]));
  const ids = [...byId.keys()];
  const results = new Map<string, FriendRating & { rank: number }>();
  const keep = (userId: string, r: Omit<FriendRating, 'username' | 'displayName' | 'avatarUrl'>, rank: number) => {
    const person = byId.get(userId);
    if (!person) return;
    const prev = results.get(userId);
    if (prev && (prev.rank > rank || (prev.rank === rank && String(prev.ratedAt || '') >= String(r.ratedAt || '')))) return;
    results.set(userId, { ...publicPerson(person), ...r, rank });
  };

  if (q.kind === 'track') {
    const isrc = usableId(q.isrc);
    const mbid = usableId(q.mbid);
    const rows = db
      .query(
        `SELECT t.id, t.user_id, t.title, t.artist, t.isrc, t.mbid, t.rating, t.is_pick, COALESCE(t.rated_at, t.updated_at) AS rated_at
           FROM tracks t
          WHERE t.user_id IN (${placeholders(ids.length)}) AND t.deleted_at IS NULL AND (t.rating IS NOT NULL OR t.is_pick = 1)
            AND (t.isrc = ? OR t.mbid = ? OR lower(t.title) LIKE ? ESCAPE '\\')`
      )
      .all(...ids, isrc || '\u0000', mbid || '\u0000', firstWordPattern(name)) as {
      id: number;
      user_id: string;
      title: string;
      artist: string;
      isrc: string;
      mbid: string;
      rating: number | null;
      is_pick: number;
      rated_at: string | null;
    }[];
    for (const r of rows) {
      const byIdMatch = (isrc && r.isrc === isrc) || (mbid && r.mbid === mbid);
      const byName = matchKey(r.title) === nameKey && (!artistKey || primaryArtistKey(r.artist) === artistKey);
      if (!byIdMatch && !byName) continue;
      keep(
        r.user_id,
        { rating: r.rating, isPick: Boolean(r.is_pick), standouts: 0, fromTracks: false, ratedAt: r.rated_at, target: { type: 'track', id: String(r.id) } },
        (r.rating !== null ? 2 : 1) + (byIdMatch ? 0.5 : 0)
      );
    }
  } else if (q.kind === 'artist') {
    const rows = db
      .query(
        `SELECT id, user_id, name, rating, COALESCE(rated_at, updated_at) AS rated_at FROM nodes
          WHERE user_id IN (${placeholders(ids.length)}) AND type = 'Artist' AND deleted_at IS NULL AND rating IS NOT NULL
            AND lower(name) LIKE ? ESCAPE '\\'`
      )
      .all(...ids, firstWordPattern(name)) as { id: string; user_id: string; name: string; rating: number; rated_at: string | null }[];
    const artistRated = new Map<string, { id: string; rating: number; ratedAt: string | null }>();
    for (const r of rows) {
      if (matchKey(r.name) !== nameKey) continue;
      const prev = artistRated.get(r.user_id);
      if (!prev || String(r.rated_at || '') > String(prev.ratedAt || '')) artistRated.set(r.user_id, { id: r.id, rating: r.rating, ratedAt: r.rated_at });
    }
    // Their ratings of the artist's albums and tracks count too: most people rate records, not artists
    const works = worksByArtist(ids, nameKey, name, db);
    for (const id of new Set([...artistRated.keys(), ...works.keys()])) {
      const own = artistRated.get(id);
      const w = works.get(id);
      const avg = w?.avg ?? null;
      const rating = own ? own.rating : avg !== null ? Math.round(avg) : null;
      if (rating === null && !w?.standouts) continue;
      keep(
        id,
        {
          rating,
          isPick: false,
          standouts: w?.standouts || 0,
          fromTracks: !own && rating !== null,
          ratedAt: own?.ratedAt ?? null,
          ...(own ? { target: { type: 'artist' as const, id: own.id } } : {}),
          ...(w ? { works: w } : {}),
        },
        own ? 3 : 2
      );
    }
  } else {
    const keys = (q.keys || []).map(usableId).filter(Boolean).slice(0, 60);
    const byKey = keys.length
      ? (db
          .query(
            `SELECT DISTINCT t.node_id FROM tracks t
              WHERE t.user_id IN (${placeholders(ids.length)}) AND t.deleted_at IS NULL
                AND (t.isrc IN (${placeholders(keys.length)}) OR t.mbid IN (${placeholders(keys.length)}))`
          )
          .all(...ids, ...keys, ...keys) as { node_id: string }[]).map(r => r.node_id)
      : [];
    const idMatched = new Set(byKey);
    const rows = db
      .query(
        `SELECT n.id, n.user_id, n.name, n.parent_id, n.rating, COALESCE(n.rated_at, n.updated_at) AS rated_at,
                (SELECT AVG(t.rating) FROM tracks t WHERE t.node_id = n.id AND t.deleted_at IS NULL AND t.rating IS NOT NULL) AS trackAvg,
                (SELECT COUNT(*) FROM tracks t WHERE t.node_id = n.id AND t.deleted_at IS NULL AND t.is_pick = 1) AS picks,
                (SELECT MAX(t.rated_at) FROM tracks t WHERE t.node_id = n.id AND t.deleted_at IS NULL) AS trackRatedAt
           FROM nodes n
          WHERE n.user_id IN (${placeholders(ids.length)}) AND n.type = 'Album' AND n.deleted_at IS NULL
            AND (lower(n.name) LIKE ? ESCAPE '\\' ${byKey.length ? `OR n.id IN (${placeholders(byKey.length)})` : ''})`
      )
      .all(...ids, firstWordPattern(name), ...byKey) as {
      id: string;
      user_id: string;
      name: string;
      parent_id: string | null;
      rating: number | null;
      rated_at: string | null;
      trackAvg: number | null;
      picks: number;
      trackRatedAt: string | null;
    }[];
    for (const r of rows) {
      const byIdMatch = idMatched.has(r.id);
      const byName = matchKey(r.name) === nameKey && (!artistKey || primaryArtistKey(albumArtist(r, db)) === artistKey);
      if (!byIdMatch && !byName) continue;
      const rating = r.rating ?? (r.trackAvg !== null ? Math.round(r.trackAvg) : null);
      if (rating === null && !r.picks) continue;
      keep(
        r.user_id,
        {
          rating,
          isPick: false,
          standouts: Number(r.picks) || 0,
          fromTracks: r.rating === null && rating !== null,
          ratedAt: r.rated_at || r.trackRatedAt,
          ...(r.rating !== null ? { target: { type: 'album' as const, id: r.id } } : {}),
        },
        r.rating !== null ? 3 : rating !== null ? 2 : 1
      );
    }
  }

  const people = [...results.values()]
    .map(({ rank: _rank, ...r }) => r)
    .sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || String(b.ratedAt || '').localeCompare(String(a.ratedAt || '')));
  const rated = people.filter(p => p.rating !== null);
  const avg = rated.length ? rated.reduce((s, p) => s + (p.rating ?? 0), 0) / rated.length : null;
  return { people, count: people.length, avg };
}

// ---------------------------------------------------------------------------
// Activity feed
// ---------------------------------------------------------------------------

interface EventRow {
  id: string;
  user_id: string;
  kind: ActivityKind;
  subject_type: SubjectType;
  subject_id: string;
  data: string;
  created_at: string;
}

export interface FeedItem {
  id: string;
  kind: ActivityKind;
  createdAt: string;
  self: boolean;
  actor: { username: string; displayName: string; avatarUrl: string };
  subject: {
    type: SubjectType;
    id: string;
    name: string;
    artist: string;
    album: string;
    cover: string;
    rating: number | null;
    isPick: boolean;
    note: string;
    /** Still in their library (a deleted crate drops out of the feed; rated items keep their old line). */
    exists: boolean;
  };
  /** Follow events: who they followed. */
  target?: { username: string; displayName: string; avatarUrl: string };
  /** How it meets your own library: "you rated it 8", "you both Standout". */
  context?: { yourRating: number | null; youStandout: boolean };
  /** Shows: the show as it is now, with what they said about it. */
  event?: LiveEvent;
  attending?: AttendanceStatus;
  /** Ratings, Standouts and shows: reactions on it (added by socialEverywhere.withFeedReactions). */
  reactions?: ReactionSummary;
}

/** Your own ratings, for the feed's context chips. Loaded once per page, only when needed. */
function viewerRatings(viewerId: string, db: Database) {
  const nodes = db
    .query("SELECT type, name, rating FROM nodes WHERE user_id = ? AND deleted_at IS NULL AND rating IS NOT NULL AND type IN ('Album', 'Artist')")
    .all(viewerId) as { type: string; name: string; rating: number }[];
  const tracks = db
    .query('SELECT title, artist, isrc, mbid, rating, is_pick FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND (rating IS NOT NULL OR is_pick = 1)')
    .all(viewerId) as { title: string; artist: string; isrc: string; mbid: string; rating: number | null; is_pick: number }[];
  const albums = new Map<string, number>();
  const artists = new Map<string, number>();
  for (const n of nodes) (n.type === 'Album' ? albums : artists).set(matchKey(n.name), n.rating);
  const trackBy = new Map<string, { rating: number | null; pick: boolean }>();
  for (const t of tracks) {
    const v = { rating: t.rating, pick: Boolean(t.is_pick) };
    const name = `${matchKey(t.title)}|${primaryArtistKey(t.artist)}`;
    for (const k of [usableId(t.isrc) && `i:${t.isrc}`, usableId(t.mbid) && `m:${t.mbid}`, `n:${name}`]) {
      if (!k) continue;
      const prev = trackBy.get(k);
      if (!prev || (prev.rating === null && v.rating !== null) || (!prev.pick && v.pick)) trackBy.set(k, { rating: v.rating ?? prev?.rating ?? null, pick: v.pick || Boolean(prev?.pick) });
    }
  }
  return { albums, artists, trackBy };
}

const PAGE_MAX = 100;

export function activityFeed(
  viewerId: string,
  options: { before?: string; limit?: number } = {},
  db: Database = defaultDb
): { items: FeedItem[]; next: string | null } {
  if (!viewerId || viewerId === DEFAULT_USER_ID || isOffline(viewerId)) return { items: [], next: null };
  const limit = Math.max(1, Math.min(PAGE_MAX, Math.floor(options.limit || 50)));
  // Cursor: "<created_at>|<id>" of the last item of the previous page
  const [beforeTime = '', beforeId = ''] = String(options.before || '').split('|');
  const me = personById(viewerId, db);
  const followed = visibleFollowed(viewerId, db).filter(o => o.vis.activity);
  const sources: { person: Person; vis: Visibility | null }[] = [...(me ? [{ person: me, vis: null }] : []), ...followed];
  if (sources.length === 0) return { items: [], next: null };
  const visById = new Map(sources.map(s => [s.person.id, s]));

  // Newest first from each person (one index range each), merged. Hidden kinds are skipped in SQL.
  const perUser = db.query(
    `SELECT id, user_id, kind, subject_type, subject_id, data, created_at FROM activity_events
      WHERE user_id = ?1 AND (?2 = '' OR created_at < ?2 OR (created_at = ?2 AND id < ?3))
        AND kind IN (SELECT value FROM json_each(?4))
      ORDER BY created_at DESC, id DESC LIMIT ?5`
  );
  let rows: EventRow[] = [];
  for (const s of sources) {
    const kinds = (Object.keys(KIND_ITEM) as ActivityKind[]).filter(k => !s.vis || s.vis[KIND_ITEM[k]]);
    if (kinds.length === 0) continue;
    rows.push(...(perUser.all(s.person.id, beforeTime, beforeId, JSON.stringify(kinds), limit + 1) as EventRow[]));
  }
  rows.sort((a, b) => (a.created_at === b.created_at ? (a.id < b.id ? 1 : -1) : a.created_at < b.created_at ? 1 : -1));
  const more = rows.length > limit;
  rows = rows.slice(0, limit);
  const last = rows[rows.length - 1];
  const next = more && last ? `${last.created_at}|${last.id}` : null;

  // Current state of the things they rated (newer rating, Standout cleared, crate deleted)
  const nodeIds = rows.filter(r => r.subject_type !== 'track' && r.subject_type !== 'user' && r.subject_type !== 'event').map(r => r.subject_id);
  const trackIds = rows.filter(r => r.subject_type === 'track').map(r => Number(r.subject_id)).filter(Number.isFinite);
  const nodeNow = new Map<string, { rating: number | null; name: string; cover_url: string; user_id: string }>();
  if (nodeIds.length) {
    for (const n of db
      .query(`SELECT id, user_id, rating, name, cover_url FROM nodes WHERE deleted_at IS NULL AND id IN (${placeholders(nodeIds.length)})`)
      .all(...nodeIds) as { id: string; user_id: string; rating: number | null; name: string; cover_url: string }[])
      nodeNow.set(n.id, n);
  }
  const trackNow = new Map<string, { rating: number | null; is_pick: number; cover_url: string; user_id: string }>();
  if (trackIds.length) {
    for (const t of db
      .query(`SELECT id, user_id, rating, is_pick, cover_url FROM tracks WHERE deleted_at IS NULL AND id IN (${placeholders(trackIds.length)})`)
      .all(...trackIds) as { id: number; user_id: string; rating: number | null; is_pick: number; cover_url: string }[])
      trackNow.set(String(t.id), t);
  }

  const showIds = rows.filter(r => r.subject_type === 'event').map(r => r.subject_id);
  const shows = showIds.length && liveReady(db) ? eventsById(showIds, viewerId, db) : new Map<string, LiveEvent>();

  let mine: ReturnType<typeof viewerRatings> | null = null;
  const items: FeedItem[] = [];
  for (const r of rows) {
    const src = visById.get(r.user_id);
    if (!src) continue;
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(r.data || '{}');
    } catch {}
    const str = (k: string) => (typeof data[k] === 'string' ? (data[k] as string) : '');
    const item: FeedItem = {
      id: r.id,
      kind: r.kind,
      createdAt: r.created_at,
      self: r.user_id === viewerId,
      actor: publicPerson(src.person),
      subject: {
        type: r.subject_type,
        id: r.subject_id,
        name: str('name'),
        artist: str('artist'),
        album: str('album'),
        cover: str('cover'),
        rating: typeof data.rating === 'number' ? data.rating : null,
        isPick: r.kind === 'standout',
        note: r.kind === 'note' ? str('note') : '',
        exists: true,
      },
    };
    if (r.kind === 'follow') {
      const target = personById(r.subject_id, db);
      if (!target || !target.username) continue;
      if (target.id !== viewerId && (isBlockedEitherWay(viewerId, target.id, db) || !visibilityFor(target.id, viewerId, db).profile)) continue;
      item.target = publicPerson(target);
    } else if (r.subject_type === 'event') {
      // Still marked, and still something they let the viewer see
      const event = shows.get(r.subject_id);
      const mark = event ? attendanceOf(r.user_id, event.id, db) : null;
      if (!event || !mark || !canSeeShow(r.user_id, viewerId, mark.audience, db)) continue;
      item.event = event;
      item.attending = mark.status;
      item.subject.id = event.id;
      item.subject.name = liveTitle(event);
      item.subject.cover = event.image;
    } else if (r.subject_type === 'track') {
      const now = trackNow.get(r.subject_id);
      if (now && now.user_id === r.user_id) {
        if (r.kind === 'rated' && now.rating !== null) item.subject.rating = now.rating;
        item.subject.isPick = Boolean(now.is_pick);
        if (!item.subject.cover) item.subject.cover = now.cover_url || '';
      } else item.subject.exists = false;
    } else {
      const now = nodeNow.get(r.subject_id);
      if (now && now.user_id === r.user_id) {
        if (r.kind === 'rated' && now.rating !== null) item.subject.rating = now.rating;
        if (now.cover_url) item.subject.cover = now.cover_url;
        if (r.kind === 'crate') item.subject.name = now.name;
      } else {
        item.subject.exists = false;
        if (r.kind === 'crate') continue;
      }
    }
    if (r.kind === 'standout' && !item.subject.isPick) continue; // took it back
    if (!item.self && (r.kind === 'rated' || r.kind === 'standout' || r.kind === 'note') && r.subject_type !== 'crate') {
      mine ??= viewerRatings(viewerId, db);
      item.context = contextFor(item, { isrc: usableId(str('isrc')), mbid: usableId(str('mbid')) }, mine);
    }
    items.push(item);
  }
  return { items, next };
}

function contextFor(item: FeedItem, ids: { isrc: string; mbid: string }, mine: ReturnType<typeof viewerRatings>): FeedItem['context'] {
  const s = item.subject;
  if (s.type === 'album') {
    const r = mine.albums.get(matchKey(s.name));
    return r !== undefined ? { yourRating: r, youStandout: false } : undefined;
  }
  if (s.type === 'artist') {
    const r = mine.artists.get(matchKey(s.name));
    return r !== undefined ? { yourRating: r, youStandout: false } : undefined;
  }
  const keys = [ids.isrc && `i:${ids.isrc}`, ids.mbid && `m:${ids.mbid}`, `n:${matchKey(s.name)}|${primaryArtistKey(s.artist)}`].filter(Boolean) as string[];
  for (const k of keys) {
    const hit = mine.trackBy.get(k);
    if (hit) return { yourRating: hit.rating, youStandout: hit.pick };
  }
  return undefined;
}
