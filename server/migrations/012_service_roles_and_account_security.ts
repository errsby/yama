import type { Migration } from './types';

export const migration012: Migration = {
  id: '012_service_roles_and_account_security',
  description: 'Service roles, account status, session details, reset codes and the account activity log',
  up: (db) => {
    const addColumn = (table: string, column: string, definition: string) => {
      const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
      }
    };

    addColumn('users', 'status', "TEXT NOT NULL DEFAULT 'active'");
    addColumn('users', 'last_login_at', 'TEXT');
    addColumn('users', 'password_changed_at', 'TEXT');

    addColumn('sessions', 'user_agent', "TEXT NOT NULL DEFAULT ''");
    addColumn('sessions', 'ip', "TEXT NOT NULL DEFAULT ''");
    addColumn('sessions', 'last_seen_at', 'TEXT');

    // Roles are now: administrator, curator, elevated, user (= no service role)
    db.exec(`
      UPDATE users SET role = 'administrator' WHERE role = 'admin';
      UPDATE users SET role = 'user'
        WHERE role IS NULL OR role NOT IN ('administrator', 'curator', 'elevated', 'user');

      CREATE TABLE IF NOT EXISTS account_codes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash TEXT UNIQUE NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now'))
      );

      -- No foreign keys: the log outlives the accounts it mentions
      CREATE TABLE IF NOT EXISTS account_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        actor_id TEXT,
        action TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        ip TEXT NOT NULL DEFAULT '',
        created_at TEXT DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_account_codes_user ON account_codes(user_id);
      CREATE INDEX IF NOT EXISTS idx_account_events_user ON account_events(user_id, id);
    `);
  },
};
