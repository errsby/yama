import type { Migration } from './types';
import { pickUsername } from '../../src/services/usernames';

/**
 * Usernames (the profile address, ymfm.pw/<username>) and follows. Two accounts that follow each
 * other are friends; that is derived, not stored. The Local Library user is not an account and
 * gets no username.
 */
export const migration013: Migration = {
  id: '013_usernames_and_follows',
  description: 'Unique usernames for every account, and the follows table (mutual follows are friends)',
  up: (db) => {
    const cols = db.query('PRAGMA table_info(users)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'username')) db.exec('ALTER TABLE users ADD COLUMN username TEXT;');
    if (!cols.some((c) => c.name === 'username_changed_at')) db.exec('ALTER TABLE users ADD COLUMN username_changed_at TEXT;');

    // Stored already lowercased, so a plain unique index is case-insensitive in effect
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL;

      CREATE TABLE IF NOT EXISTS follows (
        follower_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        followee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (follower_id, followee_id),
        CHECK (follower_id <> followee_id)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS idx_follows_followee ON follows(followee_id, follower_id);
    `);

    // Every existing account gets one, from its profile handle, then its name, then its email
    const taken = (name: string) => !!db.query('SELECT 1 FROM users WHERE username = ?').get(name);
    const rows = db
      .query("SELECT id, email, display_name FROM users WHERE username IS NULL AND id <> 'usr_local_admin' ORDER BY created_at, id")
      .all() as { id: string; email: string; display_name: string }[];
    const setName = db.prepare('UPDATE users SET username = ? WHERE id = ?');
    for (const row of rows) {
      let handle = '';
      const raw = db.query("SELECT value FROM user_settings WHERE user_id = ? AND key = 'local_profile'").get(row.id) as
        | { value: string }
        | null;
      try {
        handle = String(JSON.parse(raw?.value || '{}')?.handle || '');
      } catch {}
      setName.run(pickUsername([handle, row.display_name, row.email.split('@')[0] || ''], taken), row.id);
    }
  },
};
