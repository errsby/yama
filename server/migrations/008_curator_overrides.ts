import type { Migration } from './types';

export const migration008: Migration = {
  id: '008_curator_overrides',
  description: 'Add curator_overrides, man_registry, and curator_override_history tables for global metadata overrides, MAN lookup, and revert/reset tracking',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS curator_overrides (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('artist', 'album', 'track')),
        entity_key TEXT NOT NULL,
        man_code TEXT NOT NULL DEFAULT '',
        display_name TEXT NOT NULL,
        artist_name TEXT DEFAULT '',
        album_name TEXT DEFAULT '',
        external_ids_json TEXT NOT NULL DEFAULT '{}',
        overrides_json TEXT NOT NULL DEFAULT '{}',
        is_locked INTEGER NOT NULL DEFAULT 0,
        curator_note TEXT DEFAULT '',
        updated_by TEXT NOT NULL DEFAULT 'curator',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(entity_type, entity_key)
      );

      CREATE INDEX IF NOT EXISTS idx_curator_overrides_type_key
        ON curator_overrides(entity_type, entity_key);

      CREATE INDEX IF NOT EXISTS idx_curator_overrides_man
        ON curator_overrides(man_code);

      CREATE INDEX IF NOT EXISTS idx_curator_overrides_updated
        ON curator_overrides(updated_at DESC);

      CREATE TABLE IF NOT EXISTS man_registry (
        man_code TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('artist', 'album', 'track')),
        entity_key TEXT NOT NULL,
        display_name TEXT NOT NULL,
        artist_name TEXT DEFAULT '',
        album_name TEXT DEFAULT '',
        external_ids_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_man_registry_type_key
        ON man_registry(entity_type, entity_key);

      CREATE TABLE IF NOT EXISTS curator_override_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        override_id INTEGER,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('artist', 'album', 'track')),
        entity_key TEXT NOT NULL,
        display_name TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL,
        previous_overrides_json TEXT NOT NULL DEFAULT '{}',
        new_overrides_json TEXT NOT NULL DEFAULT '{}',
        curator_note TEXT DEFAULT '',
        actor TEXT NOT NULL DEFAULT 'curator',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_curator_history_entity
        ON curator_override_history(entity_type, entity_key, id DESC);
    `);
  },
};
