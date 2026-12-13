import type { Migration } from './types';

/**
 * Levels: user_levels is a cache (safe to delete: server/levels.ts rebuilds every row from
 * activity_events, follows and library counts). level_baselines is the one-time head start for
 * accounts that had a library before levels existed; it is taken once, read-only from their counts,
 * and never recomputed, so it is the only thing here a rebuild keeps.
 */
export const migration017: Migration = {
  id: '017_user_levels',
  description: 'Levels cache and the one-time XP baseline',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_levels (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        xp INTEGER NOT NULL DEFAULT 0,
        level INTEGER NOT NULL DEFAULT 1,
        best_level INTEGER NOT NULL DEFAULT 1,
        trust INTEGER NOT NULL DEFAULT 0,
        breakdown TEXT NOT NULL DEFAULT '{}',
        computed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS level_baselines (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        xp INTEGER NOT NULL,
        counts TEXT NOT NULL DEFAULT '{}',
        taken_at TEXT NOT NULL
      );
    `);
  },
};
