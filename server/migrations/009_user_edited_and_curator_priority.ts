import type { Migration } from './types';

export const migration009: Migration = {
  id: '009_user_edited_and_curator_priority',
  description: 'Add priority_fields_json on curator_overrides and user_edited_fields tracking on nodes and tracks',
  up: (db) => {
    const addColIfMissing = (table: string, col: string, defSql: string) => {
      const cols = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some(c => c.name === col)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${defSql};`);
      }
    };

    addColIfMissing('curator_overrides', 'priority_fields_json', "TEXT NOT NULL DEFAULT '[]'");
    addColIfMissing('nodes', 'user_edited_fields', "TEXT NOT NULL DEFAULT '[]'");
    addColIfMissing('tracks', 'user_edited_fields', "TEXT NOT NULL DEFAULT '[]'");
  },
};
