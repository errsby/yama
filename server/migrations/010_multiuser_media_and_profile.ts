import type { Migration } from './types';

export const migration010: Migration = {
  id: '010_multiuser_media_and_profile',
  description: 'Add user_media table for local content-addressed user avatars/covers and nodes.system_key for multi-user system crates',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_media (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('avatar', 'cover')),
        filename TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        created_at TEXT DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_user_media_user_kind ON user_media(user_id, kind);
      CREATE INDEX IF NOT EXISTS idx_user_media_sha ON user_media(sha256);
    `);

    const nodeCols = db.query('PRAGMA table_info(nodes)').all() as { name: string }[];
    if (!nodeCols.some(c => c.name === 'system_key')) {
      db.exec('ALTER TABLE nodes ADD COLUMN system_key TEXT DEFAULT NULL;');
    }

    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_nodes_user_system_key ON nodes(user_id, system_key);
    `);

    db.prepare(
      "UPDATE nodes SET system_key = 'deezer_recently_played' WHERE id = 'system_deezer_recently_played' AND system_key IS NULL"
    ).run();

    // Backfill any nodes/tracks/spaces created after migration 002 with NULL user_id
    db.prepare("UPDATE spaces SET user_id = 'usr_local_admin' WHERE user_id IS NULL").run();
    db.prepare("UPDATE nodes SET user_id = 'usr_local_admin' WHERE user_id IS NULL").run();
    db.prepare("UPDATE tracks SET user_id = 'usr_local_admin' WHERE user_id IS NULL").run();
  },
};
