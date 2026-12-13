import type { Migration } from './types';

export const migration006: Migration = {
  id: '006_rate_mode_reviews',
  description: 'Add Rate Mode review columns (rating, review_notes, review_tags, is_pick, review_criteria, rated_at) to tracks and nodes',
  up: (db) => {
    const hasColumn = (tableName: string, colName: string): boolean => {
      const cols = db.query(`PRAGMA table_info(${tableName})`).all() as { name: string }[];
      return cols.some(c => c.name === colName);
    };

    // Track review columns
    if (!hasColumn('tracks', 'rating')) {
      db.exec('ALTER TABLE tracks ADD COLUMN rating REAL DEFAULT NULL;');
    }
    if (!hasColumn('tracks', 'review_notes')) {
      db.exec("ALTER TABLE tracks ADD COLUMN review_notes TEXT DEFAULT '';");
    }
    if (!hasColumn('tracks', 'review_tags')) {
      db.exec("ALTER TABLE tracks ADD COLUMN review_tags TEXT DEFAULT '[]';");
    }
    if (!hasColumn('tracks', 'is_pick')) {
      db.exec('ALTER TABLE tracks ADD COLUMN is_pick INTEGER DEFAULT 0;');
    }
    if (!hasColumn('tracks', 'rated_at')) {
      db.exec('ALTER TABLE tracks ADD COLUMN rated_at TEXT DEFAULT NULL;');
    }

    // Node (container) review columns
    if (!hasColumn('nodes', 'rating')) {
      db.exec('ALTER TABLE nodes ADD COLUMN rating REAL DEFAULT NULL;');
    }
    if (!hasColumn('nodes', 'review_notes')) {
      db.exec("ALTER TABLE nodes ADD COLUMN review_notes TEXT DEFAULT '';");
    }
    if (!hasColumn('nodes', 'review_tags')) {
      db.exec("ALTER TABLE nodes ADD COLUMN review_tags TEXT DEFAULT '[]';");
    }
    if (!hasColumn('nodes', 'review_criteria')) {
      db.exec("ALTER TABLE nodes ADD COLUMN review_criteria TEXT DEFAULT '{}';");
    }
    if (!hasColumn('nodes', 'rated_at')) {
      db.exec('ALTER TABLE nodes ADD COLUMN rated_at TEXT DEFAULT NULL;');
    }
  },
};
