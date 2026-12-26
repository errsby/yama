/**
 * Deleting an account (DELETE /api/auth/account): everything keyed by the user goes, in one
 * transaction. The shared catalogue (albums, artists, heal values, heal_log, curator overrides)
 * stays; where it names the user as the one who made a change, the name is replaced.
 */
import type { Database } from 'bun:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { AccountError, assertNotLastAdministrator, confirmPassword, requireAccount } from './accounts';
import { DEFAULT_USER_ID, db as defaultDb } from './db';
import { invalidateTasteFor } from './tasteMatch';
import { USER_MEDIA_DIR } from './userMedia';

/** Stand-in for the user id where shared catalogue rows record who made a change. */
export const DELETED_ACCOUNT_ACTOR = 'deleted-account';

/**
 * Rows removed, as [table, column]. Children before parents (tracks before nodes before spaces,
 * nodes before spaces so `space_id` is never reset to the default space). `users` goes last.
 */
export const ACCOUNT_DELETE_TARGETS: ReadonlyArray<readonly [string, string]> = [
  // Sign-in
  ['sessions', 'user_id'],
  ['account_codes', 'user_id'],
  ['oauth_accounts', 'user_id'],
  ['account_events', 'user_id'],
  // Settings (local_profile, deezer_session, linked playback services, rate mode…)
  ['user_settings', 'user_id'],
  ['user_workspaces', 'user_id'],
  // Library: tracks carry ratings, reviews, notes, Standouts (is_pick) and the Recently Played log
  ['tracks', 'user_id'],
  ['nodes', 'user_id'],
  ['spaces', 'user_id'],
  // Uploaded avatars and covers (files removed after commit)
  ['user_media', 'user_id'],
  // Social
  ['follows', 'follower_id'],
  ['follows', 'followee_id'],
  ['blocks', 'blocker_id'],
  ['blocks', 'blocked_id'],
  ['reports', 'reporter_id'],
  ['reports', 'target_user_id'],
  ['sends', 'sender_id'],
  ['sends', 'recipient_id'],
  ['notifications', 'user_id'],
  ['notifications', 'actor_id'],
  ['reactions', 'user_id'],
  ['reactions', 'owner_id'],
  ['activity_events', 'user_id'],
  ['taste_scores', 'viewer_id'],
  ['taste_scores', 'other_id'],
  ['taste_refresh', 'viewer_id'],
  ['user_levels', 'user_id'],
  ['level_baselines', 'user_id'],
  // Live: shows they marked (with their rating and note) and the alerts they got. Their saved place is in user_settings
  ['live_attendance', 'user_id'],
  ['live_notices', 'user_id'],
  // Missing-content reports they filed
  ['heal_reports', 'user_id'],
];

/** Shared rows kept, with the user's id replaced: [table, column, replacement]. */
export const ACCOUNT_ANONYMISE_TARGETS: ReadonlyArray<readonly [string, string, string | null]> = [
  ['account_events', 'actor_id', null],
  ['curator_overrides', 'updated_by', DELETED_ACCOUNT_ACTOR],
  ['curator_override_history', 'actor', DELETED_ACCOUNT_ACTOR],
  ['heal_log', 'reverted_by', DELETED_ACCOUNT_ACTOR],
];

function tableHasColumn(db: Database, table: string, column: string): boolean {
  const cols = db.query(`PRAGMA table_info("${table}")`).all() as { name: string }[];
  return cols.some(c => c.name === column);
}

/**
 * Checks the password, then removes the account and everything it owns. Returns how many rows
 * went per table. Refuses the Local Library user and the last administrator.
 */
export async function deleteAccount(
  params: { userId: string; password: unknown; mediaDir?: string },
  db: Database = defaultDb
): Promise<Record<string, number>> {
  const { userId } = params;
  if (!userId || userId === DEFAULT_USER_ID) throw new AccountError('Sign in first', 401);
  if (!String(params.password || '')) throw new AccountError('Enter your password to delete your account', 400);
  await confirmPassword(userId, params.password, db);

  const mediaDir = params.mediaDir ?? USER_MEDIA_DIR;
  let files: string[] = [];
  const removed: Record<string, number> = {};

  db.transaction(() => {
    // Re-read inside the write lock: another administrator may have been demoted meanwhile
    assertNotLastAdministrator(requireAccount(userId, db), db);
    files = (db.query('SELECT DISTINCT filename FROM user_media WHERE user_id = ?').all(userId) as { filename: string }[])
      .map(r => r.filename);
    const avatar = db.query('SELECT avatar_url FROM users WHERE id = ?').get(userId) as { avatar_url: string | null } | null;
    const avatarFile = avatar?.avatar_url?.match(/^\/api\/media\/user\/([^/?#]+)$/)?.[1];
    if (avatarFile) files.push(avatarFile);

    // Cached taste scores, and the refresh marks of anyone who had them in their list
    invalidateTasteFor(userId, db);
    for (const [table, column, replacement] of ACCOUNT_ANONYMISE_TARGETS) {
      if (!tableHasColumn(db, table, column)) continue;
      db.prepare(`UPDATE "${table}" SET "${column}" = ? WHERE "${column}" = ?`).run(replacement, userId);
    }
    for (const [table, column] of ACCOUNT_DELETE_TARGETS) {
      if (!tableHasColumn(db, table, column)) continue;
      const res = db.prepare(`DELETE FROM "${table}" WHERE "${column}" = ?`).run(userId);
      removed[table] = (removed[table] ?? 0) + res.changes;
    }
    removed.users = db.prepare('DELETE FROM users WHERE id = ?').run(userId).changes;
  }).immediate();

  // Files go once the rows are committed, unless another account uses the same image
  for (const filename of new Set(files)) {
    if (!/^[a-f0-9]{64}\.(png|jpg|webp|gif|avif)$/.test(filename)) continue;
    const stillUsed = db.query('SELECT 1 FROM user_media WHERE filename = ? LIMIT 1').get(filename);
    if (stillUsed) continue;
    try {
      fs.unlinkSync(path.join(mediaDir, filename));
    } catch {}
  }
  return removed;
}
