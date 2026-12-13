import type { Migration } from './types';

/**
 * Activity: an append-only log of what people did (rated, Standout, new crate, note, followed someone),
 * read by the Activity feed. Rows are only ever added; privacy is applied when the feed is read, so a
 * later change to someone's settings hides their older activity too. Nothing is backfilled.
 * Also indexes for matching friends' ratings (ISRC, MBID/Deezer id, rated albums and artists).
 */
export const migration015: Migration = {
  id: '015_activity_events',
  description: 'Activity feed events and indexes for friends’ ratings',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS activity_events (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        subject_type TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        data TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX IF NOT EXISTS idx_activity_user_time ON activity_events(user_id, created_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_activity_subject ON activity_events(user_id, kind, subject_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_tracks_isrc ON tracks(isrc) WHERE isrc IS NOT NULL AND isrc NOT IN ('', '—');
      CREATE INDEX IF NOT EXISTS idx_tracks_mbid ON tracks(mbid) WHERE mbid IS NOT NULL AND mbid NOT IN ('', '—');
      CREATE INDEX IF NOT EXISTS idx_tracks_user_rated ON tracks(user_id) WHERE rating IS NOT NULL OR is_pick = 1;
      CREATE INDEX IF NOT EXISTS idx_nodes_user_type ON nodes(user_id, type) WHERE deleted_at IS NULL;
    `);
  },
};
