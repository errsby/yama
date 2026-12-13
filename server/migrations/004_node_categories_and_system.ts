import type { Migration } from './types';

export const migration004: Migration = {
  id: '004_node_categories_and_system',
  description: 'Add category column to nodes and ensure permanent System folder exists',
  up: (db) => {
    const hasColumn = (tableName: string, colName: string): boolean => {
      const cols = db.query(`PRAGMA table_info(${tableName})`).all() as { name: string }[];
      return cols.some(c => c.name === colName);
    };

    // 1. Add category column to nodes if not present
    if (!hasColumn('nodes', 'category')) {
      db.exec("ALTER TABLE nodes ADD COLUMN category TEXT DEFAULT NULL;");
      db.exec("CREATE INDEX IF NOT EXISTS idx_nodes_category ON nodes(category);");
    }

    // 2. Ensure inremovable root System folder exists
    const existingSystem = db.query("SELECT id FROM nodes WHERE id = 'system'").get() as { id: string } | null;
    if (!existingSystem) {
      db.prepare(`
        INSERT INTO nodes (id, parent_id, type, name, sort_order)
        VALUES ('system', NULL, 'Folder', 'System', -1000)
      `).run();
    } else {
      db.prepare(`
        UPDATE nodes
        SET parent_id = NULL, name = 'System'
        WHERE id = 'system'
      `).run();
    }
  },
};
