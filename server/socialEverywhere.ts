/**
 * Social everywhere: bringing the people you follow onto every page.
 *
 * - pageSocial(): one call per page with everything social it shows: their ratings (with reactions),
 *   which tracks they marked as Standouts, what they rated or added lately in the page's scope, how far
 *   your ratings are from theirs, who to ask about it, and (Recently Played) who played the same things.
 * - Reactions: one-tap, from a fixed set, on someone's rating or Standout.
 * - Sends: a track, album or artist sent to a friend, with a short note, landing in their Inbox.
 *
 * Everything only ever uses what each person lets the viewer see (their privacy settings), leaves out
 * anyone blocked either way, and reads only the app database: no online lookups. No HTTP here.
 */
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultDb, getUserSetting, setUserSetting } from './db';
import { AccountError, countAttempt } from './accounts';
import { createNotification, isBlockedEitherWay, isOffline } from './socialSafety';
import { relationBetween, visibilityFor } from './social';
import { canUse } from './trust';
import {
  albumArtist,
  friendsRatings,
  personById,
  placeholders,
  publicPerson,
  visibleFollowed,
  type FeedItem,
  type FriendRating,
  type Person,
  type RatingQuery,
} from './activity';
import { matchKey, primaryArtistKey, usableId } from '../src/services/matchKeys';
import { isEventId, liveTitle, type LiveStatus } from '../src/services/live';
import { attendanceOf, canSeeShow } from './live/attendance';
import { eventsById } from './live/query';
import { liveReady } from './live/store';
import { normalizeUsername } from '../src/services/usernames';
import {
  EMPTY_REACTIONS,
  HIGH_RATING,
  INBOX_SETTING_KEY,
  RECENT_DAYS,
  SEND_MAX_RECIPIENTS,
  SEND_NOTE_MAX,
  inboxAllows,
  isReactionKey,
  isSocialSubjectType,
  normalizeInboxAudience,
  pickGaps,
  type InboxAudience,
  type ReactionKey,
  type ReactionSummary,
  type SocialSubjectType,
} from '../src/services/socialEverywhere';

type PublicPerson = ReturnType<typeof publicPerson>;

const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
const signedIn = (id: string | null | undefined): id is string => Boolean(id) && id !== DEFAULT_USER_ID;

// ---------------------------------------------------------------------------
// Matching: one key set per track, shared by every piece below
// ---------------------------------------------------------------------------

const nameKey = (title: string, artist: string) => `n:${matchKey(title)}|${primaryArtistKey(artist)}`;

/** Every key a track can be found by: ISRC, MBID / Deezer id, then title + main artist. */
export function trackKeys(t: { t?: string; title?: string; a?: string; artist?: string; isrc?: string | null; mbid?: string | null; mb?: string | null }): string[] {
  const title = t.t ?? t.title ?? '';
  const artist = t.a ?? t.artist ?? '';
  const keys: string[] = [];
  const isrc = usableId(t.isrc);
  const mbid = usableId(t.mbid ?? t.mb);
  if (isrc) keys.push(`i:${isrc.toUpperCase()}`);
  if (mbid) keys.push(`m:${mbid}`);
  if (matchKey(title)) keys.push(nameKey(title, artist));
  return keys;
}

const albumKey = (name: string, artist: string) => `${matchKey(name)}|${primaryArtistKey(artist)}`;

// ---------------------------------------------------------------------------
// The page scope the client sends
// ---------------------------------------------------------------------------

export type PageKind = 'album' | 'artist' | 'track' | 'crate' | 'recent';

export interface ScopeTrack {
  /** The client's own id for the row, echoed back in `standouts`. */
  k: string;
  t: string;
  a: string;
  al?: string;
  isrc?: string;
  mbid?: string;
}

export interface PageScope {
  kind: PageKind;
  name?: string;
  artist?: string;
  isrc?: string;
  mbid?: string;
  /** Album pages: its tracks' ISRCs / MBIDs, to match an album filed under another name. */
  keys?: string[];
  tracks?: ScopeTrack[];
  /** Crates: the artists and albums in it. */
  artists?: string[];
  albums?: { name: string; artist: string }[];
}

const MAX_SCOPE_TRACKS = 400;
const MAX_SCOPE_ARTISTS = 80;
const MAX_SCOPE_ALBUMS = 120;
const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Trims what the client sent to sane sizes and shapes. */
export function normalizeScope(raw: unknown): PageScope | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind;
  if (kind !== 'album' && kind !== 'artist' && kind !== 'track' && kind !== 'crate' && kind !== 'recent') return null;
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  return {
    kind,
    name: str(r.name),
    artist: str(r.artist),
    isrc: str(r.isrc, 64),
    mbid: str(r.mbid, 80),
    keys: arr(r.keys).map(k => str(k, 80)).filter(Boolean).slice(0, 60),
    tracks: arr(r.tracks)
      .slice(0, MAX_SCOPE_TRACKS)
      .map(t => {
        const o = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
        return { k: str(o.k, 80), t: str(o.t), a: str(o.a), al: str(o.al), isrc: str(o.isrc, 64), mbid: str(o.mbid, 80) };
      })
      .filter(t => t.k && (t.t || t.isrc || t.mbid)),
    artists: arr(r.artists).map(a => str(a)).filter(Boolean).slice(0, MAX_SCOPE_ARTISTS),
    albums: arr(r.albums)
      .slice(0, MAX_SCOPE_ALBUMS)
      .map(a => {
        const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
        return { name: str(o.name), artist: str(o.artist) };
      })
      .filter(a => a.name),
  };
}

// ---------------------------------------------------------------------------
// Reactions
// ---------------------------------------------------------------------------

interface ReactionTarget {
  ownerId: string;
  type: SocialSubjectType;
  id: string;
}

const targetKey = (t: { ownerId: string; type: string; id: string }) => `${t.ownerId}|${t.type}|${t.id}`;

/** Reaction counts (from anyone not blocked with the viewer) and the viewer's own, per target. */
export function reactionSummaries(viewerId: string, targets: ReactionTarget[], db: Database = defaultDb): Map<string, ReactionSummary> {
  const out = new Map<string, ReactionSummary>();
  const unique = [...new Map(targets.map(t => [targetKey(t), t])).values()].slice(0, 300);
  if (unique.length === 0) return out;
  const where = unique.map(() => '(owner_id = ? AND subject_type = ? AND subject_id = ?)').join(' OR ');
  const rows = db
    .query(
      `SELECT r.user_id, r.owner_id, r.subject_type, r.subject_id, r.reaction FROM reactions r
         JOIN users u ON u.id = r.user_id AND u.status = 'active'
        WHERE (${where})
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ? AND b.blocked_id = r.user_id) OR (b.blocker_id = r.user_id AND b.blocked_id = ?))`
    )
    .all(...unique.flatMap(t => [t.ownerId, t.type, t.id]), viewerId, viewerId) as {
    user_id: string;
    owner_id: string;
    subject_type: string;
    subject_id: string;
    reaction: string;
  }[];
  for (const r of rows) {
    if (!isReactionKey(r.reaction)) continue;
    const key = `${r.owner_id}|${r.subject_type}|${r.subject_id}`;
    const s = out.get(key) ?? { counts: {}, total: 0, mine: null };
    s.counts[r.reaction] = (s.counts[r.reaction] || 0) + 1;
    s.total += 1;
    if (r.user_id === viewerId) s.mine = r.reaction;
    out.set(key, s);
  }
  return out;
}

/** The owner's row a reaction points at, if it's a rating, Standout or marked show the viewer may see. */
function reactableItem(viewerId: string, ownerId: string, type: SocialSubjectType, id: string, db: Database): { name: string; artist: string } | null {
  if (ownerId === viewerId) return null;
  if (isBlockedEitherWay(viewerId, ownerId, db)) return null;
  if (type === 'event') {
    if (!liveReady(db)) return null;
    const mark = attendanceOf(ownerId, id, db);
    const event = mark && canSeeShow(ownerId, viewerId, mark.audience, db) ? eventsById([id], null, db).get(id) : undefined;
    return event ? { name: liveTitle(event), artist: '' } : null;
  }
  if (!visibilityFor(ownerId, viewerId, db).ratings) return null;
  if (type === 'track') {
    const t = db
      .query('SELECT title, artist, rating, is_pick FROM tracks WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
      .get(Number(id), ownerId) as { title: string; artist: string; rating: number | null; is_pick: number } | null;
    if (!t || (t.rating === null && !t.is_pick)) return null;
    return { name: t.title, artist: t.artist };
  }
  const n = db
    .query('SELECT id, name, type, rating, parent_id FROM nodes WHERE id = ? AND user_id = ? AND deleted_at IS NULL')
    .get(id, ownerId) as { id: string; name: string; type: string; rating: number | null; parent_id: string | null } | null;
  if (!n || n.rating === null || n.type !== (type === 'album' ? 'Album' : 'Artist')) return null;
  return { name: n.name, artist: type === 'album' ? albumArtist(n, db) : '' };
}

const userIdFor = (username: string, db: Database): string => {
  const row = db.query("SELECT id FROM users WHERE username = ? AND status = 'active'").get(normalizeUsername(username)) as { id: string } | null;
  if (!row) throw new AccountError('No one has that username', 404);
  return row.id;
};

/** Reacts to someone's rating or Standout, changes the reaction, or takes it back (reaction null). */
export function setReaction(
  viewerId: string,
  input: { owner?: unknown; subjectType?: unknown; subjectId?: unknown; reaction?: unknown },
  db: Database = defaultDb
): ReactionSummary {
  if (!signedIn(viewerId)) throw new AccountError('Sign in to react', 401);
  if (isOffline(viewerId)) throw new AccountError('Your account is offline. Turn social features on to react', 403);
  if (!canUse(viewerId, 'react', db)) throw new AccountError('Reactions aren’t open to your account yet', 403);
  const type = input.subjectType;
  const id = str(input.subjectId, 80);
  if (!isSocialSubjectType(type) || !id) throw new AccountError('Nothing to react to');
  const reaction = input.reaction === null || input.reaction === '' ? null : input.reaction;
  if (reaction !== null && !isReactionKey(reaction)) throw new AccountError('Unknown reaction');
  const ownerId = userIdFor(str(input.owner, 64), db);
  const item = reactableItem(viewerId, ownerId, type, id, db);
  if (!item) throw new AccountError('That rating isn’t there anymore', 404);
  countAttempt(`react|${viewerId}`, 240);
  db.transaction(() => {
    if (reaction === null) {
      db.prepare('DELETE FROM reactions WHERE user_id = ? AND owner_id = ? AND subject_type = ? AND subject_id = ?').run(viewerId, ownerId, type, id);
      db.prepare(
        "DELETE FROM notifications WHERE user_id = ? AND kind = 'reaction' AND actor_id = ? AND subject_type = ? AND subject_id = ? AND read_at IS NULL"
      ).run(ownerId, viewerId, type, id);
    } else {
      db.prepare(
        `INSERT INTO reactions (id, user_id, owner_id, subject_type, subject_id, reaction) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, owner_id, subject_type, subject_id) DO UPDATE SET reaction = excluded.reaction`
      ).run(newId('rx'), viewerId, ownerId, type, id, reaction);
    }
  })();
  // One unread notification per person per item: a changed reaction replaces it
  if (reaction !== null) {
    createNotification(
      { userId: ownerId, kind: 'reaction', actorId: viewerId, subjectType: type, subjectId: id, data: { reaction, name: item.name, artist: item.artist, type } },
      db
    );
  }
  return reactionSummaries(viewerId, [{ ownerId, type, id }], db).get(targetKey({ ownerId, type, id })) ?? EMPTY_REACTIONS;
}

const REACTABLE = new Set(['rated', 'standout', 'show']);
/** Reactions for the Activity feed's ratings, Standouts and shows. */
export function withFeedReactions(viewerId: string, feed: { items: FeedItem[]; next: string | null }, db: Database = defaultDb) {
  const owners = new Map<string, string>();
  const targets: ReactionTarget[] = [];
  for (const it of feed.items) {
    if (!REACTABLE.has(it.kind) || !it.subject.exists || !isSocialSubjectType(it.subject.type)) continue;
    let ownerId = owners.get(it.actor.username);
    if (ownerId === undefined) {
      const row = db.query('SELECT id FROM users WHERE username = ?').get(it.actor.username) as { id: string } | null;
      ownerId = row?.id ?? '';
      owners.set(it.actor.username, ownerId);
    }
    if (ownerId) targets.push({ ownerId, type: it.subject.type, id: it.subject.id });
  }
  const sums = reactionSummaries(viewerId, targets, db);
  return {
    ...feed,
    items: feed.items.map(it => {
      const ownerId = owners.get(it.actor.username);
      if (!ownerId || !REACTABLE.has(it.kind) || !isSocialSubjectType(it.subject.type)) return it;
      return { ...it, reactions: sums.get(targetKey({ ownerId, type: it.subject.type, id: it.subject.id })) ?? EMPTY_REACTIONS };
    }),
  };
}

// ---------------------------------------------------------------------------
// One page's social facts
// ---------------------------------------------------------------------------

export interface PageRating extends FriendRating {
  reactions?: ReactionSummary;
}

export interface StandoutFact {
  count: number;
  people: PublicPerson[];
}

export interface RecentFact {
  person: PublicPerson;
  kind: 'rated' | 'standout' | 'added';
  type: 'album' | 'artist' | 'track';
  name: string;
  artist: string;
  album: string;
  cover: string;
  rating: number | null;
  /** For "added": how many tracks of it. */
  tracks?: number;
  at: string;
}

export interface GapFact {
  person: PublicPerson;
  theirs: number;
  yours: number;
  diff: number;
}

export interface AskFact {
  person: PublicPerson;
  /** What makes them worth asking, in a few words: "loved this one", "rated 3 of these artists highly". */
  line: string;
  weight: number;
}

export interface PlayedFact {
  person: PublicPerson;
  /** Of what you played this week, how much they played too. */
  shared: number;
  items: { name: string; artist: string; cover: string }[];
}

export interface PageSocial {
  ratings: { people: PageRating[]; count: number; avg: number | null } | null;
  /** Keyed by the scope track's `k`. */
  standouts: Record<string, StandoutFact>;
  recent: RecentFact[];
  gaps: GapFact[];
  ask: AskFact[];
  alsoPlayed: PlayedFact[];
  /** Your own rating of this page's subject (0–100), if you have one. */
  yours: number | null;
}

const EMPTY_PAGE: PageSocial = { ratings: null, standouts: {}, recent: [], gaps: [], ask: [], alsoPlayed: [], yours: null };

/** Your own rating of the page's album, artist or track, matched the same way as everyone else's. */
function yourRating(viewerId: string, scope: PageScope, db: Database): number | null {
  const name = scope.name || '';
  if (scope.kind === 'track') {
    const keys = new Set(trackKeys({ t: name, a: scope.artist, isrc: scope.isrc, mbid: scope.mbid }));
    const rows = db
      .query(
        `SELECT title, artist, isrc, mbid, rating FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND rating IS NOT NULL
           AND (isrc = ? OR mbid = ? OR lower(title) LIKE ? ESCAPE '\\')`
      )
      .all(viewerId, usableId(scope.isrc) || '\u0000', usableId(scope.mbid) || '\u0000', `%${(matchKey(name).split(' ')[0] || '').replace(/[\\%_]/g, m => `\\${m}`)}%`) as {
      title: string;
      artist: string;
      isrc: string;
      mbid: string;
      rating: number;
    }[];
    for (const r of rows) if (trackKeys(r).some(k => keys.has(k))) return r.rating;
    return null;
  }
  if (scope.kind !== 'album' && scope.kind !== 'artist') return null;
  const rows = db
    .query(`SELECT id, name, parent_id, rating FROM nodes WHERE user_id = ? AND type = ? AND deleted_at IS NULL AND rating IS NOT NULL`)
    .all(viewerId, scope.kind === 'album' ? 'Album' : 'Artist') as { id: string; name: string; parent_id: string | null; rating: number }[];
  const want = matchKey(name);
  const artist = primaryArtistKey(scope.artist);
  for (const r of rows) {
    if (matchKey(r.name) !== want) continue;
    if (scope.kind === 'album' && artist) {
      // Only a known, different artist rules it out
      const own = primaryArtistKey(albumArtist(r, db));
      if (own && own !== artist) continue;
    }
    return r.rating;
  }
  return null;
}

interface ScopeIndex {
  trackKeyToK: Map<string, string[]>;
  albumKeys: Set<string>;
  albumNames: Set<string>;
  artistKeys: Set<string>;
}

function indexScope(scope: PageScope): ScopeIndex {
  const trackKeyToK = new Map<string, string[]>();
  for (const t of scope.tracks || []) {
    for (const key of trackKeys(t)) {
      const list = trackKeyToK.get(key) ?? [];
      list.push(t.k);
      trackKeyToK.set(key, list);
    }
  }
  const albumKeys = new Set<string>();
  const albumNames = new Set<string>();
  const artistKeys = new Set<string>();
  const addArtist = (a: string | undefined) => {
    const k = primaryArtistKey(a);
    if (k) artistKeys.add(k);
  };
  if (scope.kind === 'album' && scope.name) {
    albumKeys.add(albumKey(scope.name, scope.artist || ''));
    albumNames.add(matchKey(scope.name));
  }
  if (scope.kind === 'artist') addArtist(scope.name);
  if (scope.kind === 'album' || scope.kind === 'track') addArtist(scope.artist);
  for (const a of scope.artists || []) addArtist(a);
  for (const a of scope.albums || []) {
    albumKeys.add(albumKey(a.name, a.artist));
    albumNames.add(matchKey(a.name));
  }
  for (const t of scope.tracks || []) {
    if (scope.kind === 'crate' || scope.kind === 'recent') addArtist(t.a);
    if (t.al && (scope.kind === 'crate' || scope.kind === 'recent')) {
      albumKeys.add(albumKey(t.al, t.a));
      albumNames.add(matchKey(t.al));
    }
  }
  return { trackKeyToK, albumKeys, albumNames, artistKeys };
}

/** Does something they rated or added belong on this page? */
function inScope(scope: PageScope, idx: ScopeIndex, item: { type: string; name: string; artist: string; album: string; isrc?: string; mbid?: string }): boolean {
  const artistK = primaryArtistKey(item.artist);
  if (scope.kind === 'artist') return Boolean(artistK) && idx.artistKeys.has(artistK) || (item.type === 'artist' && idx.artistKeys.has(matchKey(item.name)));
  if (scope.kind === 'album') {
    if (item.type === 'album') return idx.albumNames.has(matchKey(item.name)) && (!artistK || idx.artistKeys.size === 0 || idx.artistKeys.has(artistK));
    if (item.type === 'track') return idx.albumNames.has(matchKey(item.album)) && (!artistK || idx.artistKeys.size === 0 || idx.artistKeys.has(artistK));
    return false;
  }
  if (scope.kind === 'track') {
    if (item.type !== 'track') return false;
    return trackKeys({ t: item.name, a: item.artist, isrc: item.isrc, mbid: item.mbid }).some(k => idx.trackKeyToK.has(k)) || (matchKey(item.name) === matchKey(scope.name) && (!idx.artistKeys.size || idx.artistKeys.has(artistK)));
  }
  // Crates and Recently Played: anything by its artists, its albums or its tracks
  if (item.type === 'artist') return idx.artistKeys.has(matchKey(item.name));
  if (item.type === 'album') return idx.albumKeys.has(albumKey(item.name, item.artist)) || (Boolean(artistK) && idx.artistKeys.has(artistK));
  return (
    trackKeys({ t: item.name, a: item.artist, isrc: item.isrc, mbid: item.mbid }).some(k => idx.trackKeyToK.has(k)) || (Boolean(artistK) && idx.artistKeys.has(artistK))
  );
}

const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
/** tracks.created_at is "YYYY-MM-DD HH:MM:SS" (UTC); activity_events uses ISO. */
const sqlDaysAgo = (days: number) => isoDaysAgo(days).replace('T', ' ').slice(0, 19);

/** Standouts the people you follow marked on this page's tracks. */
function standoutFacts(owners: Person[], idx: ScopeIndex, db: Database): Record<string, StandoutFact> {
  const out: Record<string, StandoutFact> = {};
  if (owners.length === 0 || idx.trackKeyToK.size === 0) return out;
  const byId = new Map(owners.map(p => [p.id, p]));
  const rows = db
    .query(
      `SELECT user_id, title, artist, isrc, mbid FROM tracks
        WHERE user_id IN (${placeholders(owners.length)}) AND deleted_at IS NULL AND is_pick = 1
          AND node_id NOT IN (SELECT id FROM nodes WHERE system_key IS NOT NULL)
        LIMIT 40000`
    )
    .all(...owners.map(o => o.id)) as { user_id: string; title: string; artist: string; isrc: string; mbid: string }[];
  const seen = new Set<string>();
  for (const r of rows) {
    const person = byId.get(r.user_id);
    if (!person) continue;
    const ks = new Set<string>();
    for (const key of trackKeys(r)) for (const k of idx.trackKeyToK.get(key) ?? []) ks.add(k);
    for (const k of ks) {
      const once = `${k}|${r.user_id}`;
      if (seen.has(once)) continue;
      seen.add(once);
      const f = (out[k] ??= { count: 0, people: [] });
      f.count += 1;
      if (f.people.length < 8) f.people.push(publicPerson(person));
    }
  }
  return out;
}

/** What they rated, marked as a Standout, or added within the page's scope in the last RECENT_DAYS. */
function recentFacts(
  activityOwners: Person[],
  crateOwners: Person[],
  ratingOwnerIds: Set<string>,
  scope: PageScope,
  idx: ScopeIndex,
  db: Database
): RecentFact[] {
  const out: RecentFact[] = [];
  const since = isoDaysAgo(RECENT_DAYS);
  if (activityOwners.length) {
    const byId = new Map(activityOwners.map(p => [p.id, p]));
    const rows = db
      .query(
        `SELECT user_id, kind, subject_type, subject_id, data, created_at FROM activity_events
          WHERE user_id IN (${placeholders(activityOwners.length)}) AND kind IN ('rated', 'standout') AND created_at >= ?
          ORDER BY created_at DESC LIMIT 3000`
      )
      .all(...activityOwners.map(p => p.id), since) as { user_id: string; kind: 'rated' | 'standout'; subject_type: string; subject_id: string; data: string; created_at: string }[];
    for (const r of rows) {
      // Ratings and Standouts follow the ratings setting as well as activity
      if (!ratingOwnerIds.has(r.user_id)) continue;
      if (r.subject_type !== 'album' && r.subject_type !== 'artist' && r.subject_type !== 'track') continue;
      let d: Record<string, unknown> = {};
      try {
        d = JSON.parse(r.data || '{}');
      } catch {}
      const item = {
        type: r.subject_type,
        name: str(d.name),
        artist: str(d.artist),
        album: str(d.album),
        isrc: str(d.isrc, 64),
        mbid: str(d.mbid, 80),
      };
      if (!item.name || !inScope(scope, idx, item)) continue;
      const person = byId.get(r.user_id);
      if (!person) continue;
      out.push({
        person: publicPerson(person),
        kind: r.kind,
        type: r.subject_type,
        name: item.name,
        artist: item.artist,
        album: item.album,
        cover: str(d.cover, 600),
        rating: typeof d.rating === 'number' ? d.rating : null,
        at: r.created_at,
      });
    }
  }
  if (crateOwners.length) {
    const byId = new Map(crateOwners.map(p => [p.id, p]));
    const rows = db
      .query(
        `SELECT t.user_id, t.title, t.artist, t.album, t.isrc, t.mbid, COALESCE(NULLIF(t.cover_url, ''), n.cover_url, '') AS cover, t.created_at
           FROM tracks t JOIN nodes n ON n.id = t.node_id
          WHERE t.user_id IN (${placeholders(crateOwners.length)}) AND t.deleted_at IS NULL AND t.created_at >= ? AND n.system_key IS NULL AND n.deleted_at IS NULL
          ORDER BY t.created_at DESC LIMIT 4000`
      )
      .all(...crateOwners.map(p => p.id), sqlDaysAgo(RECENT_DAYS)) as {
      user_id: string;
      title: string;
      artist: string;
      album: string;
      isrc: string;
      mbid: string;
      cover: string;
      created_at: string;
    }[];
    // One line per person per album added
    const groups = new Map<string, RecentFact>();
    for (const r of rows) {
      if (!inScope(scope, idx, { type: 'track', name: r.title, artist: r.artist, album: r.album, isrc: r.isrc, mbid: r.mbid })) continue;
      const person = byId.get(r.user_id);
      if (!person) continue;
      const key = `${r.user_id}|${albumKey(r.album || r.title, r.artist)}`;
      const g = groups.get(key);
      if (g) {
        g.tracks = (g.tracks || 0) + 1;
        if (!g.cover && r.cover) g.cover = r.cover;
        continue;
      }
      groups.set(key, {
        person: publicPerson(person),
        kind: 'added',
        type: r.album ? 'album' : 'track',
        name: r.album || r.title,
        artist: r.artist,
        album: r.album,
        cover: r.cover || '',
        rating: null,
        tracks: 1,
        at: r.created_at.includes('T') ? r.created_at : `${r.created_at.replace(' ', 'T')}Z`,
      });
    }
    out.push(...groups.values());
  }
  // Newest first (one time format for both sources); a rating or Standout beats "added" for the same thing
  const KIND_RANK = { standout: 0, rated: 1, added: 2 } as const;
  for (const f of out) {
    const t = Date.parse(f.at);
    if (!Number.isNaN(t)) f.at = new Date(Math.floor(t / 1000) * 1000).toISOString();
  }
  out.sort((a, b) => (a.at === b.at ? KIND_RANK[a.kind] - KIND_RANK[b.kind] : a.at < b.at ? 1 : -1));
  const ranked = [...out].sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind]);
  const best = new Map<string, RecentFact>();
  for (const f of ranked) {
    const k = `${f.person.username}|${f.type}|${matchKey(f.name)}|${primaryArtistKey(f.artist)}`;
    if (!best.has(k)) best.set(k, f);
  }
  const keepSet = new Set(best.values());
  out.splice(0, out.length, ...out.filter(f => keepSet.has(f)));
  const seen = new Set<string>();
  return out
    .filter(f => {
      const k = `${f.person.username}|${f.type}|${matchKey(f.name)}|${primaryArtistKey(f.artist)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 16);
}

/** Their high ratings in the page's scope, for "who to ask". */
function askFacts(owners: Person[], scope: PageScope, idx: ScopeIndex, ratings: PageRating[], db: Database): AskFact[] {
  if (owners.length === 0) return [];
  const byId = new Map(owners.map(p => [p.id, p]));
  const byUsername = new Map(ratings.map(r => [r.username, r]));
  const albums = db
    .query(
      `SELECT n.id, n.user_id, n.name, n.parent_id, n.rating FROM nodes n
        WHERE n.user_id IN (${placeholders(owners.length)}) AND n.type = 'Album' AND n.deleted_at IS NULL AND n.rating >= ?
        LIMIT 20000`
    )
    .all(...owners.map(o => o.id), HIGH_RATING) as { id: string; user_id: string; name: string; parent_id: string | null; rating: number }[];
  const tracks = db
    .query(
      `SELECT user_id, title, artist, album, isrc, mbid, rating, is_pick FROM tracks
        WHERE user_id IN (${placeholders(owners.length)}) AND deleted_at IS NULL AND (rating >= ? OR is_pick = 1)
          AND node_id NOT IN (SELECT id FROM nodes WHERE system_key IS NOT NULL)
        LIMIT 40000`
    )
    .all(...owners.map(o => o.id), HIGH_RATING) as {
    user_id: string;
    title: string;
    artist: string;
    album: string;
    isrc: string;
    mbid: string;
    rating: number | null;
    is_pick: number;
  }[];
  const per = new Map<string, { albums: Set<string>; artists: Set<string>; tracks: number; thisOne: 'loved' | 'standout' | null }>();
  const get = (id: string) => {
    let p = per.get(id);
    if (!p) per.set(id, (p = { albums: new Set(), artists: new Set(), tracks: 0, thisOne: null }));
    return p;
  };
  const subjectAlbum = scope.kind === 'album' && scope.name ? matchKey(scope.name) : '';
  for (const a of albums) {
    const artist = albumArtist(a, db);
    const artistK = primaryArtistKey(artist);
    const p = () => get(a.user_id);
    if (subjectAlbum && matchKey(a.name) === subjectAlbum && (!idx.artistKeys.size || idx.artistKeys.has(artistK))) {
      p().thisOne = 'loved';
      continue;
    }
    if (artistK && idx.artistKeys.has(artistK)) {
      p().albums.add(matchKey(a.name));
      p().artists.add(artistK);
    }
  }
  for (const t of tracks) {
    const artistK = primaryArtistKey(t.artist);
    if (scope.kind === 'track' && inScope(scope, idx, { type: 'track', name: t.title, artist: t.artist, album: t.album, isrc: t.isrc, mbid: t.mbid })) {
      const p = get(t.user_id);
      p.thisOne = t.is_pick ? 'standout' : p.thisOne || 'loved';
      continue;
    }
    if (artistK && idx.artistKeys.has(artistK) && (t.rating ?? 0) >= HIGH_RATING) {
      const p = get(t.user_id);
      p.tracks += 1;
      p.artists.add(artistK);
    }
  }
  const out: AskFact[] = [];
  for (const [id, p] of per) {
    const person = byId.get(id);
    if (!person) continue;
    let line = '';
    let weight = 0;
    if (p.thisOne === 'standout') {
      line = 'made it a Standout';
      weight = 100;
    } else if (p.thisOne === 'loved') {
      line = scope.kind === 'track' ? 'rated it highly' : 'loved this one';
      weight = 90;
    } else if (scope.kind === 'crate' || scope.kind === 'recent') {
      if (p.artists.size >= 2) {
        line = `rated ${p.artists.size} of these artists highly`;
        weight = p.artists.size * 5;
      }
    } else if (p.albums.size > 0) {
      line = `rated ${p.albums.size === 1 ? 'one' : p.albums.size} of ${scope.kind === 'artist' ? 'their' : 'this artist’s'} albums highly`;
      weight = p.albums.size * 10;
    } else if (p.tracks >= 2) {
      line = `rated ${p.tracks} of ${scope.kind === 'artist' ? 'their' : 'this artist’s'} tracks highly`;
      weight = p.tracks * 3;
    }
    if (!line) continue;
    // Someone already in the ratings list with a rating of this very thing says it there
    const listed = byUsername.get(person.username);
    if (listed && listed.rating !== null && !listed.fromTracks && p.thisOne) continue;
    out.push({ person: publicPerson(person), line, weight });
  }
  return out.sort((a, b) => b.weight - a.weight).slice(0, 3);
}

/** Recently Played: who you follow played the same things this week. */
function playedFacts(viewerId: string, owners: Person[], db: Database): PlayedFact[] {
  if (owners.length === 0) return [];
  const since = Math.floor(Date.now() / 1000) - 7 * 86_400;
  const rpRows = (ids: string[]) =>
    db
      .query(
        `SELECT t.user_id, t.title, t.artist, t.album, t.isrc, t.mbid, COALESCE(NULLIF(t.cover_url, ''), '') AS cover FROM tracks t
           JOIN nodes n ON n.id = t.node_id AND n.system_key = 'deezer_recently_played'
          WHERE t.user_id IN (${placeholders(ids.length)}) AND t.deleted_at IS NULL AND t.played_at >= ?
          LIMIT 20000`
      )
      .all(...ids, since) as { user_id: string; title: string; artist: string; album: string; isrc: string; mbid: string; cover: string }[];
  const mine = rpRows([viewerId]);
  if (mine.length === 0) return [];
  const myKeys = new Set(mine.flatMap(r => trackKeys(r)));
  const myArtists = new Set(mine.map(r => primaryArtistKey(r.artist)).filter(Boolean));
  const byId = new Map(owners.map(p => [p.id, p]));
  const per = new Map<string, { shared: Set<string>; artists: Set<string>; items: PlayedFact['items'] }>();
  for (const r of rpRows(owners.map(o => o.id))) {
    const keys = trackKeys(r);
    const song = keys[keys.length - 1] || '';
    const p = per.get(r.user_id) ?? { shared: new Set<string>(), artists: new Set<string>(), items: [] };
    per.set(r.user_id, p);
    if (keys.some(k => myKeys.has(k))) {
      if (!p.shared.has(song) && p.items.length < 4) p.items.push({ name: r.title, artist: r.artist, cover: r.cover });
      p.shared.add(song);
    } else if (myArtists.has(primaryArtistKey(r.artist))) p.artists.add(primaryArtistKey(r.artist));
  }
  const out: PlayedFact[] = [];
  for (const [id, p] of per) {
    const person = byId.get(id);
    if (!person || p.shared.size === 0) continue;
    out.push({ person: publicPerson(person), shared: p.shared.size, items: p.items });
  }
  return out.sort((a, b) => b.shared - a.shared).slice(0, 6);
}

export function pageSocial(viewerId: string, rawScope: unknown, db: Database = defaultDb): PageSocial {
  if (!signedIn(viewerId) || isOffline(viewerId)) return EMPTY_PAGE;
  const scope = normalizeScope(rawScope);
  if (!scope) throw new AccountError('Unknown page');
  const followed = visibleFollowed(viewerId, db);
  if (followed.length === 0) return { ...EMPTY_PAGE, yours: yourRating(viewerId, scope, db) };
  const ratingOwners = followed.filter(o => o.vis.ratings).map(o => o.person);
  const activityOwners = followed.filter(o => o.vis.activity).map(o => o.person);
  const crateOwners = followed.filter(o => o.vis.crates && o.vis.activity).map(o => o.person);
  const historyOwners = followed.filter(o => o.vis.history).map(o => o.person);
  const idx = indexScope(scope);

  let ratings: PageSocial['ratings'] = null;
  if ((scope.kind === 'album' || scope.kind === 'artist' || scope.kind === 'track') && scope.name) {
    const q: RatingQuery = { kind: scope.kind, name: scope.name, artist: scope.artist, isrc: scope.isrc, mbid: scope.mbid, keys: scope.keys };
    const base = friendsRatings(viewerId, q, db);
    const ids = new Map(followed.map(o => [o.person.username, o.person.id]));
    const targets: ReactionTarget[] = [];
    for (const p of base.people) {
      const ownerId = ids.get(p.username);
      if (ownerId && p.target) targets.push({ ownerId, type: p.target.type, id: p.target.id });
    }
    const sums = reactionSummaries(viewerId, targets, db);
    ratings = {
      ...base,
      people: base.people.map(p => {
        const ownerId = ids.get(p.username);
        if (!ownerId || !p.target) return p;
        return { ...p, reactions: sums.get(targetKey({ ownerId, type: p.target.type, id: p.target.id })) ?? EMPTY_REACTIONS };
      }),
    };
  }
  const yours = yourRating(viewerId, scope, db);
  const gaps =
    yours !== null && ratings
      ? pickGaps(
          ratings.people
            .filter(p => p.rating !== null && !p.fromTracks)
            .map(p => ({ person: { username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl }, theirs: p.rating as number, yours }))
        )
      : [];
  return {
    ratings,
    standouts: standoutFacts(ratingOwners, idx, db),
    recent: recentFacts(activityOwners, crateOwners, new Set(ratingOwners.map(p => p.id)), scope, idx, db),
    gaps,
    // Who to ask is for things you haven't made up your mind about
    ask: yours === null && scope.kind !== 'recent' ? askFacts(ratingOwners, scope, idx, ratings?.people ?? [], db) : [],
    alsoPlayed: scope.kind === 'recent' ? playedFacts(viewerId, historyOwners, db) : [],
    yours,
  };
}

// ---------------------------------------------------------------------------
// Sending music: the Inbox
// ---------------------------------------------------------------------------

export function getInboxAudience(userId: string): InboxAudience {
  return normalizeInboxAudience(getUserSetting(userId, INBOX_SETTING_KEY));
}

export function setInboxAudience(userId: string, value: unknown): InboxAudience {
  if (!signedIn(userId)) throw new AccountError('Sign in first', 401);
  const v = normalizeInboxAudience(value);
  setUserSetting(userId, INBOX_SETTING_KEY, v);
  return v;
}

/** May this person send to that one right now? */
export function canSendTo(senderId: string, recipientId: string, db: Database = defaultDb): boolean {
  if (!signedIn(senderId) || senderId === recipientId) return false;
  if (isBlockedEitherWay(senderId, recipientId, db)) return false;
  if (isOffline(senderId) || isOffline(recipientId)) return false;
  const active = db.query("SELECT 1 FROM users WHERE id = ? AND status = 'active' AND username IS NOT NULL").get(recipientId);
  if (!active) return false;
  const rel = relationBetween(senderId, recipientId, db);
  return inboxAllows(getInboxAudience(recipientId), { recipientFollowsSender: rel.followedBy, senderFollowsRecipient: rel.following });
}

/** Who you can send music to: people who follow you and whose Inbox setting lets you in. */
export function sendTargets(viewerId: string, db: Database = defaultDb): PublicPerson[] {
  if (!signedIn(viewerId)) return [];
  const followers = db
    .query(
      `SELECT u.id, u.username, u.display_name AS displayName, COALESCE(u.avatar_url, '') AS avatarUrl FROM users u
         JOIN follows f ON f.follower_id = u.id
        WHERE f.followee_id = ? AND u.status = 'active' AND u.username IS NOT NULL AND u.id <> ?
        ORDER BY lower(COALESCE(u.display_name, u.username))`
    )
    .all(viewerId, DEFAULT_USER_ID) as Person[];
  return followers.filter(p => canSendTo(viewerId, p.id, db)).map(publicPerson);
}

export interface SendSubject {
  type: SocialSubjectType;
  name: string;
  artist: string;
  album: string;
  cover: string;
  isrc: string;
  mbid: string;
  /** Shows: which one, and its date at the venue. `album` holds the venue and town. */
  eventId?: string;
  date?: string;
  time?: string | null;
  status?: LiveStatus;
}

const safeCover = (v: unknown) => {
  const s = str(v, 600);
  return /^https:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
};

/** A show as it is now, for the Inbox: the sender only says which one. */
function eventSubject(id: unknown, db: Database): SendSubject | null {
  if (!isEventId(id) || !liveReady(db)) return null;
  const e = eventsById([id], null, db).get(id);
  if (!e) return null;
  const venue = [e.venue?.name, e.venue?.city].filter(Boolean).join(', ');
  return { type: 'event', name: liveTitle(e), artist: '', album: venue, cover: safeCover(e.image), isrc: '', mbid: '', eventId: e.id, date: e.date, time: e.time, status: e.status };
}

export function normalizeSendSubject(raw: unknown, db: Database = defaultDb): SendSubject | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isSocialSubjectType(r.type)) return null;
  if (r.type === 'event') {
    // Dropped from the listings since it was sent: what was sent still shows
    const kept = typeof r.date === 'string' && isEventId(r.eventId) ? { eventId: r.eventId, date: r.date.slice(0, 10) } : null;
    const now = eventSubject(r.eventId, db);
    if (now || !kept) return now;
    return { type: 'event', name: str(r.name, 200), artist: '', album: str(r.album, 200), cover: '', isrc: '', mbid: '', ...kept };
  }
  const name = str(r.name, 200).trim();
  if (!name) return null;
  return {
    type: r.type,
    name,
    artist: str(r.artist, 200).trim(),
    album: str(r.album, 200).trim(),
    cover: safeCover(r.cover),
    isrc: usableId(str(r.isrc, 64)),
    mbid: usableId(str(r.mbid, 80)),
  };
}

/** Sends one thing to up to SEND_MAX_RECIPIENTS people. Each gets a notification and an Inbox entry. */
export function sendMusic(
  senderId: string,
  input: { to?: unknown; subject?: unknown; note?: unknown },
  db: Database = defaultDb
): { sent: string[]; refused: string[] } {
  if (!signedIn(senderId)) throw new AccountError('Sign in to send music', 401);
  if (isOffline(senderId)) throw new AccountError('Your account is offline. Turn social features on to send music', 403);
  if (!canUse(senderId, 'sendMusic', db)) throw new AccountError('Sending music isn’t open to your account yet', 403);
  const asked = (input.subject && typeof input.subject === 'object' ? input.subject : {}) as Record<string, unknown>;
  const subject = asked.type === 'event' ? eventSubject(asked.eventId, db) : normalizeSendSubject(input.subject, db);
  if (!subject) throw new AccountError('Nothing to send');
  const to = [...new Set((Array.isArray(input.to) ? input.to : []).map(u => normalizeUsername(str(u, 64))).filter(Boolean))];
  if (to.length === 0) throw new AccountError('Choose who to send it to');
  if (to.length > SEND_MAX_RECIPIENTS) throw new AccountError(`Send to ${SEND_MAX_RECIPIENTS} people at most`);
  const note = str(input.note, SEND_NOTE_MAX * 2).replace(/\s+/g, ' ').trim().slice(0, SEND_NOTE_MAX);
  countAttempt(`send|${senderId}`, 40);
  const sent: string[] = [];
  const refused: string[] = [];
  for (const username of to) {
    const row = db.query("SELECT id FROM users WHERE username = ? AND status = 'active'").get(username) as { id: string } | null;
    if (!row || !canSendTo(senderId, row.id, db)) {
      refused.push(username);
      continue;
    }
    const id = newId('snd');
    db.prepare('INSERT INTO sends (id, sender_id, recipient_id, subject_type, data, note) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      senderId,
      row.id,
      subject.type,
      JSON.stringify(subject),
      note
    );
    createNotification(
      { userId: row.id, kind: 'send', actorId: senderId, subjectType: 'send', subjectId: id, data: { name: subject.name, artist: subject.artist, type: subject.type, ...(subject.eventId ? { eventId: subject.eventId } : {}) }, collapse: false },
      db
    );
    sent.push(username);
  }
  if (sent.length === 0) throw new AccountError(refused.length === 1 ? `@${refused[0]} isn’t taking music from you` : 'None of them are taking music from you');
  return { sent, refused };
}

export interface InboxItem {
  id: string;
  from: PublicPerson;
  subject: SendSubject;
  note: string;
  createdAt: string;
  done: boolean;
}

export function inbox(
  userId: string,
  options: { show?: 'open' | 'all'; before?: string; limit?: number } = {},
  db: Database = defaultDb
): { items: InboxItem[]; open: number; next: string | null } {
  if (!signedIn(userId) || isOffline(userId)) return { items: [], open: 0, next: null };
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit || 40)));
  const before = str(options.before, 40);
  const onlyOpen = options.show !== 'all';
  const visible = `JOIN users u ON u.id = s.sender_id AND u.status = 'active' AND u.username IS NOT NULL
      WHERE s.recipient_id = ?
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = s.recipient_id AND b.blocked_id = s.sender_id) OR (b.blocker_id = s.sender_id AND b.blocked_id = s.recipient_id))`;
  const rows = db
    .query(
      `SELECT s.id, s.data, s.note, s.created_at, s.done_at, u.id AS uid, u.username, u.display_name AS displayName, COALESCE(u.avatar_url, '') AS avatarUrl
         FROM sends s ${visible}
          ${onlyOpen ? 'AND s.done_at IS NULL' : ''} AND (? = '' OR s.created_at < ?)
        ORDER BY s.created_at DESC, s.id DESC LIMIT ?`
    )
    .all(userId, before, before, limit + 1) as {
    id: string;
    data: string;
    note: string;
    created_at: string;
    done_at: string | null;
    uid: string;
    username: string;
    displayName: string;
    avatarUrl: string;
  }[];
  const open = Number((db.query(`SELECT COUNT(*) AS c FROM sends s ${visible} AND s.done_at IS NULL`).get(userId) as { c: number }).c);
  const items: InboxItem[] = [];
  for (const r of rows.slice(0, limit)) {
    let data: unknown = null;
    try {
      data = JSON.parse(r.data || '{}');
    } catch {}
    const subject = normalizeSendSubject(data, db);
    if (!subject) continue;
    items.push({
      id: r.id,
      from: publicPerson({ id: r.uid, username: r.username, displayName: r.displayName, avatarUrl: r.avatarUrl }),
      subject,
      note: r.note || '',
      createdAt: r.created_at,
      done: Boolean(r.done_at),
    });
  }
  const last = rows.length > limit ? rows[limit - 1] : undefined;
  return { items, open, next: last ? last.created_at : null };
}

export function setSendDone(userId: string, id: string, done: boolean, db: Database = defaultDb): void {
  if (!signedIn(userId)) throw new AccountError('Sign in first', 401);
  const res = db
    .prepare(`UPDATE sends SET done_at = ${done ? "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')" : 'NULL'} WHERE id = ? AND recipient_id = ?`)
    .run(str(id, 40), userId);
  if (res.changes === 0) throw new AccountError('That isn’t in your Inbox', 404);
  // Opening it from the Inbox reads its notification too
  db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND kind = 'send' AND subject_id = ? AND read_at IS NULL").run(userId, id);
}

export { personById };
