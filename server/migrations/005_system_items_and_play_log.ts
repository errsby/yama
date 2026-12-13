import type { Migration } from './types';

export const migration005: Migration = {
  id: '005_system_items_and_play_log',
  description: 'Remove legacy System root folder (system items now live in a fixed drawer strip) and add tracks.played_at for the append-only Recently Played log',
  up: (db) => {
    const hasColumn = (tableName: string, colName: string): boolean => {
      const cols = db.query(`PRAGMA table_info(${tableName})`).all() as { name: string }[];
      return cols.some(c => c.name === colName);
    };

    // 1. Remove the legacy 'system' root folder. Its children (if any) are moved to the root first,
    //    because deleting a node cascades to its descendants.
    db.prepare("UPDATE nodes SET parent_id = NULL WHERE parent_id = 'system'").run();
    db.prepare("DELETE FROM nodes WHERE id = 'system'").run();

    // 2. Play timestamp for Recently Played rows. Existing rows stay NULL, which marks them as the
    //    legacy snapshot (see server/recentlyPlayed.ts).
    if (!hasColumn('tracks', 'played_at')) {
      db.exec('ALTER TABLE tracks ADD COLUMN played_at INTEGER DEFAULT NULL;');
    }

    // 3. Clear any category accidentally set on system items
    db.prepare("UPDATE nodes SET category = NULL WHERE id = 'system_deezer_recently_played'").run();
  },
};
