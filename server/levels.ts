/**
 * Levels and trust, computed on the server. The tables, curve and trust policy are pure and shared
 * (src/services/levels.ts); this file gathers the inputs from the database and caches the result.
 *
 * XP is always rebuilt from sources, never added to in place:
 *  - activity_events (append-only): each rated / standout / note / crate / follow counts once per thing,
 *    with per-day caps, plus "active days";
 *  - friends (mutual follows), from the follows table;
 *  - level_baselines: a one-time head start for libraries that predate levels (frozen once taken).
 * user_levels is only a cache of the result (and best_level, so a level-up is announced once).
 *
 * Plug-in points for later social work: add an activity kind + an XP_RULES entry; read trust through
 * server/trust.ts (never from user_levels directly); report outcomes feed standingFor().
 */
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultDb } from './db';
import { createNotification } from './socialSafety';
import {
  baselineXp,
  daysSince,
  levelFromXp,
  nextTrustStep,
  TRUST_LEVELS,
  trustFor,
  xpFromActions,
  XP_RULES,
  type BaselineCounts,
  type OwnLevel,
  type PublicLevel,
  type Standing,
  type TrustLevel,
  type XpAction,
  type XpSource,
} from '../src/services/levels';

/** Accounts created after this start at zero: everything they do is counted from events. */
export const LEVELS_START = '2026-12-13T00:00:00.000Z';

/** How long a cached result is reused before it is recomputed on read. */
const CACHE_MS = 60 * 1000;

/** SQLite datetime('now') ("2026-01-02 03:04:05") or ISO, as ISO. */
export const toIso = (s: string | null | undefined): string => {
  if (!s) return new Date(0).toISOString();
  const iso = s.includes('T') ? s : `${s.replace(' ', 'T')}Z`;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date(0).toISOString();
};

const CRATE_TYPES = "('Folder', 'Playlist')";
const NOT_SYSTEM_TRACK = 'AND node_id NOT IN (SELECT id FROM nodes WHERE system_key IS NOT NULL)';
const count = (db: Database, sql: string, ...args: string[]) => ((db.query(sql).get(...args) as { n: number } | null)?.n ?? 0);

/** Library counts for the baseline. Read-only. */
export function libraryCounts(userId: string, db: Database = defaultDb): BaselineCounts {
  const ratings =
    count(db, "SELECT COUNT(*) AS n FROM nodes WHERE user_id = ? AND deleted_at IS NULL AND rating IS NOT NULL AND rating > 0 AND type IN ('Album', 'Artist')", userId) +
    count(db, `SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND rating IS NOT NULL AND rating > 0 ${NOT_SYSTEM_TRACK}`, userId);
  const standouts = count(db, `SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND is_pick = 1 ${NOT_SYSTEM_TRACK}`, userId);
  const notes =
    count(db, "SELECT COUNT(*) AS n FROM nodes WHERE user_id = ? AND deleted_at IS NULL AND TRIM(COALESCE(review_notes, '')) <> ''", userId) +
    count(db, `SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND deleted_at IS NULL AND TRIM(COALESCE(review_notes, '')) <> '' ${NOT_SYSTEM_TRACK}`, userId);
  const crates = count(db, `SELECT COUNT(*) AS n FROM nodes WHERE user_id = ? AND deleted_at IS NULL AND system_key IS NULL AND type IN ${CRATE_TYPES}`, userId);
  return { ratings, standouts, notes, crates };
}

/** The frozen head start, taken the first time it is asked for. */
export function baselineFor(userId: string, accountCreatedAt: string, db: Database = defaultDb): { xp: number; takenAt: string } {
  const row = db.query('SELECT xp, taken_at FROM level_baselines WHERE user_id = ?').get(userId) as { xp: number; taken_at: string } | null;
  if (row) return { xp: row.xp, takenAt: row.taken_at };
  const created = toIso(accountCreatedAt);
  // New accounts: no head start, and every event since they joined counts
  const fresh = created >= LEVELS_START;
  const counts = fresh ? { ratings: 0, standouts: 0, notes: 0, crates: 0 } : libraryCounts(userId, db);
  const xp = baselineXp(counts);
  const takenAt = fresh ? created : new Date().toISOString();
  db.prepare('INSERT OR IGNORE INTO level_baselines (user_id, xp, counts, taken_at) VALUES (?, ?, ?, ?)').run(userId, xp, JSON.stringify(counts), takenAt);
  const kept = db.query('SELECT xp, taken_at FROM level_baselines WHERE user_id = ?').get(userId) as { xp: number; taken_at: string } | null;
  return kept ? { xp: kept.xp, takenAt: kept.taken_at } : { xp, takenAt };
}

const ACTIVITY_SOURCES = new Set<XpSource>(['rated', 'standout', 'note', 'crate', 'follow']);

/** Counted actions from the event log after the baseline: first time per (kind, thing), plus active days. */
export function eventActions(userId: string, since: string, db: Database = defaultDb): XpAction[] {
  const firsts = db
    .query('SELECT kind, subject_id, MIN(created_at) AS at FROM activity_events WHERE user_id = ? GROUP BY kind, subject_id')
    .all(userId) as Array<{ kind: string; subject_id: string; at: string }>;
  const actions: XpAction[] = [];
  for (const f of firsts) {
    if (!ACTIVITY_SOURCES.has(f.kind as XpSource)) continue;
    if (toIso(f.at) <= since) continue;
    actions.push({ source: f.kind as XpSource, at: toIso(f.at) });
  }
  const days = db
    .query("SELECT DISTINCT substr(created_at, 1, 10) AS day FROM activity_events WHERE user_id = ? AND kind <> 'follow' AND created_at > ?")
    .all(userId, since) as Array<{ day: string }>;
  for (const d of days) actions.push({ source: 'activeDay', at: `${d.day}T12:00:00.000Z` });
  return actions;
}

/** Friends (mutual follows of active accounts), dated when the second follow happened. */
export function friendActions(userId: string, db: Database = defaultDb): XpAction[] {
  const rows = db
    .query(
      `SELECT MAX(a.created_at, b.created_at) AS at FROM follows a
         JOIN follows b ON b.follower_id = a.followee_id AND b.followee_id = a.follower_id
         JOIN users u ON u.id = a.followee_id
        WHERE a.follower_id = ? AND u.status = 'active'`
    )
    .all(userId) as Array<{ at: string }>;
  return rows.map(r => ({ source: 'friend' as const, at: toIso(r.at) }));
}

/** How someone stands, for trust. The hook for moderation: upheld reports restrict, a pile of open ones means review. */
export function standingFor(userId: string, status: string, db: Database = defaultDb): Standing {
  if (status !== 'active') return 'restricted';
  const upheld = count(db, "SELECT COUNT(*) AS n FROM reports WHERE target_user_id = ? AND status = 'upheld'", userId);
  if (upheld > 0) return 'restricted';
  const since = new Date(Date.now() - 30 * 86400000).toISOString().replace('T', ' ').slice(0, 19);
  const reporters = count(db, "SELECT COUNT(DISTINCT reporter_id) AS n FROM reports WHERE target_user_id = ? AND status = 'open' AND created_at >= ?", userId, since);
  return reporters >= 3 ? 'under_review' : 'good';
}

export interface LevelResult {
  publicLevel: PublicLevel;
  own: OwnLevel;
  trust: TrustLevel;
}

/** Compute someone's level and trust from scratch, and refresh the cache. Announces a level-up once. */
export function computeLevel(userId: string, db: Database = defaultDb, { notify = true } = {}): LevelResult | null {
  if (!userId || userId === DEFAULT_USER_ID) return null;
  const user = db.query('SELECT created_at, status FROM users WHERE id = ?').get(userId) as { created_at: string; status: string } | null;
  if (!user) return null;
  const baseline = baselineFor(userId, user.created_at, db);
  const friends = friendActions(userId, db);
  const actions = [...eventActions(userId, baseline.takenAt, db), ...friends];
  const { xp: earnedXp, bySource } = xpFromActions(actions, XP_RULES);
  if (baseline.xp > 0) bySource.baseline = baseline.xp;
  const progress = levelFromXp(earnedXp + baseline.xp);
  const accountDays = daysSince(toIso(user.created_at));
  const trustInput = { accountDays, level: progress.level, standing: standingFor(userId, user.status, db) };
  const trust = trustFor(trustInput);

  const prev = db.query('SELECT best_level FROM user_levels WHERE user_id = ?').get(userId) as { best_level: number } | null;
  const best = Math.max(prev?.best_level ?? 0, progress.level);
  db.prepare(
    `INSERT INTO user_levels (user_id, xp, level, best_level, trust, breakdown, computed_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET xp = excluded.xp, level = excluded.level, best_level = excluded.best_level,
       trust = excluded.trust, breakdown = excluded.breakdown, computed_at = excluded.computed_at`
  ).run(userId, progress.xp, progress.level, best, trust, JSON.stringify(bySource), new Date().toISOString());
  // The first computation is not a level-up; after that, a new best level is announced once
  if (notify && prev && progress.level > prev.best_level) {
    createNotification({ userId, kind: 'level_up', subjectType: 'level', subjectId: String(progress.level), data: { level: progress.level, title: progress.title } }, db);
  }

  const publicLevel: PublicLevel = {
    level: progress.level,
    title: progress.title,
    xp: progress.xp,
    nextLevelXp: progress.nextLevelXp,
    levelStartXp: progress.levelStartXp,
    toNext: progress.toNext,
  };
  return {
    publicLevel,
    trust,
    own: { ...publicLevel, bySource, trust: { level: trust, ...TRUST_LEVELS[trust], next: nextTrustStep(trustInput) } },
  };
}

/** Cached when fresh, else recomputed. */
function levelFor(userId: string, db: Database): LevelResult | null {
  const row = db.query('SELECT computed_at FROM user_levels WHERE user_id = ?').get(userId) as { computed_at: string } | null;
  if (row && Date.now() - Date.parse(row.computed_at) < CACHE_MS) {
    const cached = cachedLevel(userId, db);
    if (cached) return cached;
  }
  return computeLevel(userId, db);
}

function cachedLevel(userId: string, db: Database): LevelResult | null {
  const row = db.query('SELECT xp, trust, breakdown FROM user_levels WHERE user_id = ?').get(userId) as { xp: number; trust: number; breakdown: string } | null;
  const user = db.query('SELECT created_at, status FROM users WHERE id = ?').get(userId) as { created_at: string; status: string } | null;
  if (!row || !user) return null;
  const p = levelFromXp(row.xp);
  const trust = (Math.min(3, Math.max(0, row.trust)) as TrustLevel);
  let bySource: OwnLevel['bySource'] = {};
  try {
    bySource = JSON.parse(row.breakdown) || {};
  } catch {}
  const publicLevel: PublicLevel = { level: p.level, title: p.title, xp: p.xp, nextLevelXp: p.nextLevelXp, levelStartXp: p.levelStartXp, toNext: p.toNext };
  const trustInput = { accountDays: daysSince(toIso(user.created_at)), level: p.level, standing: standingFor(userId, user.status, db) };
  return { publicLevel, trust, own: { ...publicLevel, bySource, trust: { level: trust, ...TRUST_LEVELS[trust], next: nextTrustStep(trustInput) } } };
}

/** Your own level, breakdown and trust. */
export function ownLevel(userId: string, db: Database = defaultDb): OwnLevel | null {
  try {
    return levelFor(userId, db)?.own ?? null;
  } catch (err) {
    console.warn('[levels] not computed:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Someone's public level (no breakdown, no trust). The caller applies privacy. */
export function publicLevel(userId: string, db: Database = defaultDb): PublicLevel | null {
  try {
    return levelFor(userId, db)?.publicLevel ?? null;
  } catch (err) {
    console.warn('[levels] not computed:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** The cached trust level, computing it if missing. For server/trust.ts only. */
export function trustLevelOf(userId: string, db: Database = defaultDb): TrustLevel {
  return levelFor(userId, db)?.trust ?? 0;
}

/** Recompute every account (after changing XP_RULES, or to rebuild a dropped cache). No notifications. */
export function rebuildAllLevels(db: Database = defaultDb): number {
  const ids = db.query('SELECT id FROM users WHERE id <> ?').all(DEFAULT_USER_ID) as Array<{ id: string }>;
  for (const { id } of ids) computeLevel(id, db, { notify: false });
  return ids.length;
}
