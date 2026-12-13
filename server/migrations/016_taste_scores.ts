import type { Migration } from './types';

/**
 * Taste match: cached scores for "People with your taste". A viewer's rows are recomputed in the
 * background (server/tasteMatch.ts); taste_refresh records when, and when the viewer last asked.
 * Nothing here is shown without the privacy and block checks applied again when read.
 */
export const migration016: Migration = {
  id: '016_taste_scores',
  description: 'Cached taste-match scores',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS taste_scores (
        viewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        other_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        score INTEGER NOT NULL,
        shared INTEGER NOT NULL,
        computed_at TEXT NOT NULL,
        PRIMARY KEY (viewer_id, other_id)
      );
      CREATE INDEX IF NOT EXISTS idx_taste_scores_rank ON taste_scores(viewer_id, score DESC);
      CREATE TABLE IF NOT EXISTS taste_refresh (
        viewer_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        refreshed_at TEXT NOT NULL,
        requested_at TEXT NOT NULL
      );
    `);
  },
};
