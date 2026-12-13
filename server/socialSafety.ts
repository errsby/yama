/**
 * Privacy settings, blocks, reports and notifications: the foundations the social features sit on.
 * No HTTP here; routes are in socialRoutes.ts. Accounts and social data are server-only.
 */
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultDb, getUserSetting, setUserSetting } from './db';
import { AccountError, countAttempt } from './accounts';
import {
  PRIVACY_SETTING_KEY,
  REPORT_REASONS,
  normalizePrivacy,
  type PrivacySettings,
} from '../src/services/privacy';

const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

// ---------------------------------------------------------------------------
// Privacy
// ---------------------------------------------------------------------------

export function getPrivacy(userId: string): PrivacySettings {
  let raw: unknown = null;
  try {
    raw = JSON.parse(getUserSetting(userId, PRIVACY_SETTING_KEY) || 'null');
  } catch {}
  return normalizePrivacy(raw);
}

/** Saves the parts given; the rest keep their current values. */
export function setPrivacy(userId: string, patch: unknown): PrivacySettings {
  if (userId === DEFAULT_USER_ID) throw new AccountError('Sign in to change who can see your profile', 401);
  const next = normalizePrivacy({ ...getPrivacy(userId), ...(patch && typeof patch === 'object' ? patch : {}) });
  setUserSetting(userId, PRIVACY_SETTING_KEY, JSON.stringify(next));
  return next;
}

// ---------------------------------------------------------------------------
// Offline accounts: all-or-nothing opt-out of every social feature
// ---------------------------------------------------------------------------

export const OFFLINE_SETTING_KEY = 'social_offline';

/**
 * An offline account takes no part in anything social: no one can find, see or follow it, it gets no
 * reactions, music or social notifications, and it sees nothing of anyone else's (it browses public
 * profiles like a signed-out visitor). Its follows are kept, inert, and come back if it goes online again.
 */
export function isOffline(userId: string | null | undefined): boolean {
  if (!userId || userId === DEFAULT_USER_ID) return false;
  return getUserSetting(userId, OFFLINE_SETTING_KEY) === '1';
}

export function setOffline(userId: string, offline: boolean): boolean {
  if (userId === DEFAULT_USER_ID) throw new AccountError('Sign in first', 401);
  setUserSetting(userId, OFFLINE_SETTING_KEY, offline ? '1' : '0');
  return offline;
}

/** Kinds of notification caused by someone else's social action: none of them reach an offline account. */
const SOCIAL_KINDS = new Set(['follow', 'follow_back', 'reaction', 'send']);

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

/** Either account blocked the other: they are hidden from each other everywhere. */
export function isBlockedEitherWay(a: string | null, b: string, db: Database = defaultDb): boolean {
  if (!a || a === DEFAULT_USER_ID || a === b) return false;
  return !!db.query('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)').get(a, b, b, a);
}

/** SQL that is true when `col` (a user id) and the viewer have blocked each other in either direction. */
export const blockedWithViewerSql = (col: string) =>
  `EXISTS (SELECT 1 FROM blocks bk WHERE (bk.blocker_id = ? AND bk.blocked_id = ${col}) OR (bk.blocker_id = ${col} AND bk.blocked_id = ?))`;

/** Blocks someone: follows both ways and notifications between the two are removed. */
export function blockUser(blockerId: string, targetId: string, db: Database = defaultDb): void {
  if (blockerId === DEFAULT_USER_ID) throw new AccountError('Sign in to block people', 401);
  if (blockerId === targetId) throw new AccountError('You can’t block yourself');
  countAttempt(`block|${blockerId}`, 60);
  db.transaction(() => {
    db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id) VALUES (?, ?)').run(blockerId, targetId);
    db.prepare('DELETE FROM follows WHERE (follower_id = ? AND followee_id = ?) OR (follower_id = ? AND followee_id = ?)').run(
      blockerId,
      targetId,
      targetId,
      blockerId
    );
    db.prepare('DELETE FROM notifications WHERE (user_id = ? AND actor_id = ?) OR (user_id = ? AND actor_id = ?)').run(
      blockerId,
      targetId,
      targetId,
      blockerId
    );
  })();
}

export function unblockUser(blockerId: string, targetId: string, db: Database = defaultDb): void {
  if (blockerId === DEFAULT_USER_ID) throw new AccountError('Sign in first', 401);
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(blockerId, targetId);
}

/** Everyone this account has blocked, newest first (for Settings). Includes accounts that changed name. */
export function listBlocked(userId: string, db: Database = defaultDb) {
  return db
    .query(
      `SELECT u.username, u.display_name AS displayName, COALESCE(u.avatar_url, '') AS avatarUrl, b.created_at AS blockedAt
       FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ? AND u.username IS NOT NULL
       ORDER BY b.created_at DESC`
    )
    .all(userId) as { username: string; displayName: string; avatarUrl: string; blockedAt: string }[];
}

// ---------------------------------------------------------------------------
// Reports (collected only: reviewing them is for later, with role permissions still undecided)
// ---------------------------------------------------------------------------

const REASON_KEYS = new Set<string>(REPORT_REASONS.map(r => r.key));

export function reportUser(
  reporterId: string,
  targetId: string,
  input: { reason?: unknown; details?: unknown; subjectType?: unknown; subjectId?: unknown },
  db: Database = defaultDb
): { id: string } {
  if (reporterId === DEFAULT_USER_ID) throw new AccountError('Sign in to report', 401);
  if (reporterId === targetId) throw new AccountError('You can’t report yourself');
  const reason = String(input.reason || '');
  if (!REASON_KEYS.has(reason)) throw new AccountError('Choose a reason');
  countAttempt(`report|${reporterId}`, 20);
  const id = newId('rpt');
  db.prepare(
    'INSERT INTO reports (id, reporter_id, target_user_id, subject_type, subject_id, reason, details) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    reporterId,
    targetId,
    String(input.subjectType || 'profile').slice(0, 40),
    input.subjectId ? String(input.subjectId).slice(0, 200) : null,
    reason,
    String(input.details || '').trim().slice(0, 1000)
  );
  return { id };
}

/** Your own sent reports, newest first: who, why, when. Their status stays "Received" until reviewing exists. */
export function listMyReports(
  reporterId: string,
  limit = 20,
  db: Database = defaultDb
): { id: string; username: string; displayName: string; avatarUrl: string; reason: string; createdAt: string }[] {
  return db
    .query(
      `SELECT r.id, u.username AS username, u.display_name AS displayName, COALESCE(u.avatar_url, '') AS avatarUrl,
              r.reason, r.created_at AS createdAt
         FROM reports r JOIN users u ON u.id = r.target_user_id
        WHERE r.reporter_id = ?
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT ?`
    )
    .all(reporterId, Math.max(1, Math.min(100, Math.floor(limit) || 20))) as {
    id: string;
    username: string;
    displayName: string;
    avatarUrl: string;
    reason: string;
    createdAt: string;
  }[];
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

/**
 * One table for every kind. Today: 'follow' (someone followed you) and 'follow_back' (someone you follow
 * followed you back: you are friends). Later kinds (reactions, sent tracks, comments, milestones) only need
 * a new `kind` string, with `subject_type`/`subject_id` pointing at the thing and `data` for anything else.
 */
export type NotificationKind = 'follow' | 'follow_back' | (string & {});

export interface NotificationInput {
  userId: string;
  kind: NotificationKind;
  actorId?: string | null;
  subjectType?: string | null;
  subjectId?: string | null;
  data?: Record<string, unknown>;
  /** Replace an unread one of the same kind, actor and subject instead of stacking duplicates. */
  collapse?: boolean;
}

export function createNotification(input: NotificationInput, db: Database = defaultDb): string | null {
  const { userId, kind, actorId = null, subjectType = null, subjectId = null, data = {}, collapse = true } = input;
  if (!userId || userId === DEFAULT_USER_ID || userId === actorId) return null;
  if (actorId && isBlockedEitherWay(actorId, userId, db)) return null;
  if ((actorId || SOCIAL_KINDS.has(kind)) && (isOffline(userId) || isOffline(actorId))) return null;
  const id = newId('ntf');
  db.transaction(() => {
    if (collapse) {
      db.prepare(
        `DELETE FROM notifications WHERE user_id = ? AND kind = ? AND read_at IS NULL
           AND actor_id IS ? AND subject_type IS ? AND subject_id IS ?`
      ).run(userId, kind, actorId, subjectType, subjectId);
    }
    db.prepare(
      'INSERT INTO notifications (id, user_id, kind, actor_id, subject_type, subject_id, data) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(id, userId, kind, actorId, subjectType, subjectId, JSON.stringify(data));
    // Keep the newest 500 per account
    db.prepare(
      `DELETE FROM notifications WHERE user_id = ? AND id NOT IN
         (SELECT id FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 500)`
    ).run(userId, userId);
  })();
  return id;
}

/** Takes back an unread notification when its cause is undone (an unfollow right after a follow). */
export function withdrawNotification(userId: string, kind: NotificationKind, actorId: string, db: Database = defaultDb): void {
  db.prepare('DELETE FROM notifications WHERE user_id = ? AND kind = ? AND actor_id = ? AND read_at IS NULL').run(userId, kind, actorId);
}

export interface NotificationView {
  id: string;
  kind: string;
  createdAt: string;
  read: boolean;
  actor: { username: string; displayName: string; avatarUrl: string } | null;
  subjectType: string | null;
  subjectId: string | null;
  data: Record<string, unknown>;
}

export function listNotifications(userId: string, limit = 50, before = '', db: Database = defaultDb) {
  const cap = Math.min(Math.max(Math.floor(limit) || 50, 1), 100);
  const rows = db
    .query(
      `SELECT n.id, n.kind, n.created_at, n.read_at, n.subject_type, n.subject_id, n.data,
              n.actor_id, u.username, u.display_name, u.avatar_url, u.status
       FROM notifications n LEFT JOIN users u ON u.id = n.actor_id
       WHERE n.user_id = ? AND (? = '' OR n.created_at < ?)
         AND (n.actor_id IS NULL OR (u.status = 'active' AND u.username IS NOT NULL))
       ORDER BY n.created_at DESC, n.rowid DESC LIMIT ?`
    )
    .all(userId, before, before, cap + 1) as {
    id: string;
    kind: string;
    created_at: string;
    read_at: string | null;
    subject_type: string | null;
    subject_id: string | null;
    data: string;
    actor_id: string | null;
    username: string | null;
    display_name: string | null;
    avatar_url: string | null;
  }[];
  const items: NotificationView[] = rows.slice(0, cap).map(r => {
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(r.data || '{}') || {};
    } catch {}
    let displayName = r.display_name || '';
    let avatarUrl = r.avatar_url || '';
    if (r.username && r.actor_id) {
      try {
        const profile = JSON.parse(getUserSetting(r.actor_id, 'local_profile') || '{}');
        if (typeof profile?.displayName === 'string' && profile.displayName) displayName = profile.displayName;
        if (!avatarUrl && typeof profile?.avatarUrl === 'string') avatarUrl = profile.avatarUrl;
      } catch {}
    }
    return {
      id: r.id,
      kind: r.kind,
      createdAt: r.created_at,
      read: !!r.read_at,
      actor: r.username ? { username: r.username, displayName, avatarUrl } : null,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      data,
    };
  });
  return { notifications: items, unread: unreadCount(userId, db), more: rows.length > cap };
}

export function unreadCount(userId: string, db: Database = defaultDb): number {
  return Number(
    (
      db
        .query(
          `SELECT COUNT(*) AS c FROM notifications n LEFT JOIN users u ON u.id = n.actor_id
           WHERE n.user_id = ? AND n.read_at IS NULL AND (n.actor_id IS NULL OR u.status = 'active')`
        )
        .get(userId) as { c: number }
    ).c
  );
}

/** Marks the given ones read, or all of them when `ids` is empty. */
export function markNotificationsRead(userId: string, ids: string[] = [], db: Database = defaultDb): number {
  if (ids.length === 0) {
    db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL").run(userId);
  } else {
    const list = ids.slice(0, 200);
    db.prepare(
      `UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL AND id IN (${list.map(() => '?').join(',')})`
    ).run(userId, ...list);
  }
  return unreadCount(userId, db);
}
