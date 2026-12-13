/**
 * Taste match between two accounts, and "People with your taste". Scoring is in
 * src/services/tasteScore.ts; this file reads the ratings and applies privacy and blocks.
 *
 * Privacy: the other person's ratings count only when the viewer may see them (visibility.ratings,
 * which also needs a visible profile), and never across a block. The viewer's own ratings are theirs.
 * One pair's result is cached in memory for a short while; the privacy check runs on every request.
 *
 * People with your taste: scores against everyone the viewer could see, kept in taste_scores
 * (migration 016). A viewer's rows are recomputed when older than STALE_MS: the first time while the
 * request waits, after that in the background (the page shows the older rows meanwhile). Rows are
 * filtered again when read, so a later follow, block or privacy change hides them at once.
 */
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultDb } from './db';
import { isBlockedEitherWay, isOffline } from './socialSafety';
import { visibilityFor } from './social';
import { MIN_SHARED, tasteMatch, type TasteItem, type TasteResult } from '../src/services/tasteScore';
import { normalizeLayout } from '../src/services/profileLayout';

const PAIR_TTL_MS = 2 * 60 * 1000;
const STALE_MS = 6 * 60 * 60 * 1000;
const MAX_CANDIDATES = 400;
const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Reading someone's rated items
// ---------------------------------------------------------------------------

/**
 * Folders the person keeps off their profile, with everything inside them, as node ids. Ratings in them
 * never count toward taste match, on either side.
 */
export function hiddenNodeSet(userId: string, db: Database = defaultDb): Set<string> {
  const row = db.query("SELECT value FROM user_settings WHERE user_id = ? AND key = 'profile_layout'").get(userId) as { value: string } | null;
  let ids: string[] = [];
  try {
    ids = normalizeLayout(JSON.parse(row?.value || '{}')).hiddenNodeIds;
  } catch {
    ids = [];
  }
  if (ids.length === 0) return new Set();
  const rows = db
    .query(
      `WITH RECURSIVE h(id) AS (
         SELECT id FROM nodes WHERE user_id = ? AND id IN (${ids.map(() => '?').join(',')})
         UNION SELECT n.id FROM nodes n JOIN h ON n.parent_id = h.id
       ) SELECT id FROM h`
    )
    .all(userId, ...ids) as { id: string }[];
  return new Set(rows.map(r => r.id));
}

export function ratedItems(userId: string, db: Database = defaultDb): TasteItem[] {
  const hidden = hiddenNodeSet(userId, db);
  const tracks = db
    .query(
      `SELECT t.id, t.node_id, t.title AS name, t.artist, t.album, COALESCE(NULLIF(t.cover_url, ''), n.cover_url, '') AS cover, t.rating, t.is_pick, t.isrc, t.mbid
         FROM tracks t JOIN nodes n ON n.id = t.node_id AND n.deleted_at IS NULL AND n.system_key IS NULL
        WHERE t.user_id = ? AND t.deleted_at IS NULL AND (t.rating IS NOT NULL OR t.is_pick = 1)`
    )
    .all(userId) as { id: string; node_id: string; name: string; artist: string; album: string; cover: string; rating: number | null; is_pick: number; isrc: string; mbid: string }[];
  const nodes = db
    .query(
      `SELECT n.id, n.type, n.name, COALESCE(n.cover_url, '') AS cover, n.rating,
              COALESCE(p.name, (SELECT t.artist FROM tracks t WHERE t.node_id = n.id AND t.deleted_at IS NULL ORDER BY t.sort_order LIMIT 1), '') AS artist
         FROM nodes n LEFT JOIN nodes p ON p.id = n.parent_id AND p.type = 'Artist'
        WHERE n.user_id = ? AND n.deleted_at IS NULL AND n.system_key IS NULL AND n.type IN ('Album', 'Artist') AND n.rating IS NOT NULL`
    )
    .all(userId) as { id: string; type: string; name: string; cover: string; rating: number; artist: string }[];
  return [
    ...nodes.filter(n => !hidden.has(n.id)).map(n => ({
      kind: n.type === 'Artist' ? ('artist' as const) : ('album' as const),
      id: n.id,
      name: n.name,
      artist: n.type === 'Artist' ? n.name : n.artist,
      album: n.type === 'Album' ? n.name : '',
      cover: n.cover,
      rating: n.rating,
      isPick: false,
    })),
    ...tracks.filter(t => !hidden.has(t.node_id)).map(t => ({
      kind: 'track' as const,
      id: t.id,
      name: t.name,
      artist: t.artist || '',
      album: t.album || '',
      cover: t.cover,
      rating: t.rating,
      isPick: Boolean(t.is_pick),
      isrc: t.isrc || '',
      mbid: t.mbid || '',
    })),
  ];
}

// ---------------------------------------------------------------------------
// One pair: the profile badge and Taste tab
// ---------------------------------------------------------------------------

/** Whether the viewer may compare with this account at all: signed in, not themselves, no block, ratings visible. */
export function canCompare(viewerId: string, otherId: string, db: Database = defaultDb): boolean {
  if (!viewerId || viewerId === DEFAULT_USER_ID || viewerId === otherId || otherId === DEFAULT_USER_ID) return false;
  if (isBlockedEitherWay(viewerId, otherId, db)) return false;
  if (isOffline(viewerId) || isOffline(otherId)) return false;
  return visibilityFor(otherId, viewerId, db).ratings;
}

const pairCache = new Map<string, { at: number; result: TasteResult }>();

export function clearTasteCache(): void {
  pairCache.clear();
}

/**
 * After someone changes which folders are kept off their profile: forget every score that involved them.
 * Their own list, and the list of anyone who had them in it, is worked out afresh on the next visit, so a
 * hidden folder never shows through an old score.
 */
export function invalidateTasteFor(userId: string, db: Database = defaultDb): void {
  for (const key of pairCache.keys()) if (key.startsWith(`${userId}|`) || key.endsWith(`|${userId}`)) pairCache.delete(key);
  db.transaction(() => {
    db.query('DELETE FROM taste_refresh WHERE viewer_id = ? OR viewer_id IN (SELECT viewer_id FROM taste_scores WHERE other_id = ?)').run(userId, userId);
    db.query('DELETE FROM taste_scores WHERE other_id = ? OR viewer_id = ?').run(userId, userId);
  })();
}

export type TasteAnswer = ({ available: true } & TasteResult) | { available: false; reason: 'private' | 'self' };

export function tasteWith(viewerId: string, otherId: string, db: Database = defaultDb): TasteAnswer {
  if (viewerId === otherId) return { available: false, reason: 'self' };
  if (!canCompare(viewerId, otherId, db)) return { available: false, reason: 'private' };
  const key = `${viewerId}|${otherId}`;
  const hit = pairCache.get(key);
  if (hit && Date.now() - hit.at < PAIR_TTL_MS) return { available: true, ...hit.result };
  const result = tasteMatch(ratedItems(viewerId, db), ratedItems(otherId, db));
  pairCache.set(key, { at: Date.now(), result });
  if (pairCache.size > 2000) {
    const cutoff = Date.now() - PAIR_TTL_MS;
    for (const [k, v] of pairCache) if (v.at < cutoff) pairCache.delete(k);
  }
  return { available: true, ...result };
}

// ---------------------------------------------------------------------------
// People with your taste
// ---------------------------------------------------------------------------

/** Accounts worth scoring for this viewer: active, with a username, not followed yet, ratings visible. */
function candidates(viewerId: string, db: Database): string[] {
  const rows = db
    .query(
      `SELECT u.id FROM users u
        WHERE u.status = 'active' AND u.username IS NOT NULL AND u.id <> ? AND u.id <> ?
          AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followee_id = u.id)
          AND EXISTS (SELECT 1 FROM tracks t WHERE t.user_id = u.id AND (t.rating IS NOT NULL OR t.is_pick = 1)
                      UNION ALL SELECT 1 FROM nodes n WHERE n.user_id = u.id AND n.rating IS NOT NULL)
        ORDER BY COALESCE(u.last_login_at, u.created_at) DESC
        LIMIT ?`
    )
    .all(viewerId, DEFAULT_USER_ID, viewerId, MAX_CANDIDATES) as { id: string }[];
  return rows.map(r => r.id).filter(id => canCompare(viewerId, id, db));
}

/** Recomputes the viewer's stored scores. */
export function refreshTasteScores(viewerId: string, db: Database = defaultDb): number {
  const mine = ratedItems(viewerId, db);
  const scored = candidates(viewerId, db)
    .map(id => ({ id, r: tasteMatch(mine, ratedItems(id, db)) }))
    .filter(x => x.r.score !== null);
  const at = nowIso();
  db.transaction(() => {
    db.query('DELETE FROM taste_scores WHERE viewer_id = ?').run(viewerId);
    const ins = db.query('INSERT INTO taste_scores (viewer_id, other_id, score, shared, computed_at) VALUES (?, ?, ?, ?, ?)');
    for (const x of scored) ins.run(viewerId, x.id, x.r.score, x.r.shared, at);
    db.query(
      `INSERT INTO taste_refresh (viewer_id, refreshed_at, requested_at) VALUES (?, ?, ?)
       ON CONFLICT(viewer_id) DO UPDATE SET refreshed_at = excluded.refreshed_at`
    ).run(viewerId, at, at);
  })();
  return scored.length;
}

const refreshing = new Set<string>();

function refreshSoon(viewerId: string, db: Database): void {
  if (refreshing.has(viewerId)) return;
  refreshing.add(viewerId);
  setTimeout(() => {
    try {
      refreshTasteScores(viewerId, db);
    } catch (err) {
      console.warn('[taste] refresh failed:', err);
    } finally {
      refreshing.delete(viewerId);
    }
  }, 0);
}

export interface TastePerson {
  username: string;
  displayName: string;
  avatarUrl: string;
  score: number;
  shared: number;
}

export function peopleWithYourTaste(viewerId: string, limit = 30, db: Database = defaultDb): { people: TastePerson[]; computedAt: string | null } {
  if (!viewerId || viewerId === DEFAULT_USER_ID) return { people: [], computedAt: null };
  const state = db.query('SELECT refreshed_at FROM taste_refresh WHERE viewer_id = ?').get(viewerId) as { refreshed_at: string } | null;
  if (!state) refreshTasteScores(viewerId, db);
  else {
    db.query('UPDATE taste_refresh SET requested_at = ? WHERE viewer_id = ?').run(nowIso(), viewerId);
    if (Date.now() - Date.parse(state.refreshed_at) > STALE_MS) refreshSoon(viewerId, db);
  }
  const rows = db
    .query(
      `SELECT s.other_id AS id, s.score, s.shared, s.computed_at, u.username, u.display_name AS displayName, COALESCE(u.avatar_url, '') AS avatarUrl
         FROM taste_scores s JOIN users u ON u.id = s.other_id
        WHERE s.viewer_id = ? AND s.shared >= ? AND u.status = 'active' AND u.username IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.followee_id = s.other_id)
        ORDER BY s.score DESC, s.shared DESC
        LIMIT ?`
    )
    .all(viewerId, MIN_SHARED, viewerId, Math.max(1, Math.min(100, limit)) * 2) as {
    id: string;
    score: number;
    shared: number;
    computed_at: string;
    username: string;
    displayName: string;
    avatarUrl: string;
  }[];
  const people = rows
    .filter(r => canCompare(viewerId, r.id, db))
    .slice(0, Math.max(1, Math.min(100, limit)))
    .map(r => ({ username: r.username, displayName: r.displayName || r.username, avatarUrl: r.avatarUrl, score: r.score, shared: r.shared }));
  const at = db.query('SELECT refreshed_at FROM taste_refresh WHERE viewer_id = ?').get(viewerId) as { refreshed_at: string } | null;
  return { people, computedAt: at?.refreshed_at || null };
}

/** Background upkeep: refresh a few stale viewers who opened the page in the last two weeks. */
export function startTasteRefresher(db: Database = defaultDb): () => void {
  const tick = () => {
    try {
      const staleBefore = new Date(Date.now() - STALE_MS).toISOString();
      const seenAfter = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
      const due = db
        .query('SELECT viewer_id FROM taste_refresh WHERE refreshed_at < ? AND requested_at > ? ORDER BY refreshed_at LIMIT 10')
        .all(staleBefore, seenAfter) as { viewer_id: string }[];
      for (const d of due) refreshTasteScores(d.viewer_id, db);
    } catch (err) {
      console.warn('[taste] background refresh failed:', err);
    }
  };
  const timer = setInterval(tick, 30 * 60 * 1000);
  return () => clearInterval(timer);
}
