import type { Migration } from './types';

export const migration011: Migration = {
  id: '011_media_wire_archive',
  description: 'Add media_wire_archives table for background-curated daily music wire snapshots',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS media_wire_archives (
        date_key TEXT PRIMARY KEY,
        edition_date TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        lead_title TEXT NOT NULL DEFAULT '',
        story_count INTEGER NOT NULL DEFAULT 0,
        sources_count INTEGER NOT NULL DEFAULT 0,
        diff_ratio REAL NOT NULL DEFAULT 1.0,
        story_ids_json TEXT NOT NULL DEFAULT '[]',
        payload_json TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        updated_at TEXT DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_media_wire_archives_generated
        ON media_wire_archives(generated_at DESC);
    `);
  },
};
