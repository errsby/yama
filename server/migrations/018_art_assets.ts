import type { Migration } from './types';

/**
 * Artwork for artists and albums that had none (server/artHeal.ts): the Deezer image URL, found by
 * background jobs. Items are queued when a page shows them without a picture and by a slow scan of the
 * library. status: queued, found, none (nothing found yet; tried again later). Library rows stay as they
 * are: API responses fill empty covers from here.
 */
export const migration018: Migration = {
  id: '018_art_assets',
  description: 'Artwork URLs for artists and albums without any, filled by background jobs',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS art_assets (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        artist TEXT NOT NULL,
        album TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'queued',
        url TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        tries INTEGER NOT NULL DEFAULT 0,
        requested_at TEXT NOT NULL,
        next_try_at TEXT NOT NULL,
        checked_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_art_assets_queue ON art_assets(status, next_try_at);
      CREATE INDEX IF NOT EXISTS idx_art_assets_kind ON art_assets(kind, status);
    `);
  },
};
