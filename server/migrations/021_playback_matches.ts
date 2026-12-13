import type { Migration } from './types';

/**
 * Playback matches: which Spotify or Apple Music track plays a library track, found once and shared by
 * everyone (catalogue-like data, no account in it). Keyed by provider and match key: the ISRC when there
 * is one, else the folded artist and title (src/services/playback/logic.ts matchCacheKey).
 *
 * external_id is NULL when the provider has no confident match, so it isn't searched again for a while.
 */
export const migration021: Migration = {
  id: '021_playback_matches',
  description: 'Shared cache of Spotify / Apple Music matches for library tracks',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS playback_matches (
        provider TEXT NOT NULL,
        match_key TEXT NOT NULL,
        external_id TEXT,
        confidence REAL NOT NULL DEFAULT 0,
        matched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (provider, match_key)
      );
    `);
  },
};
