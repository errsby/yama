import type { Migration } from './types';

export const migration007: Migration = {
  id: '007_rate_mode_defaults',
  description: 'Ensure Rate Mode is enabled by default and persisted in settings table',
  up: (db) => {
    const insertDefault = db.prepare(`
      INSERT OR IGNORE INTO settings (key, value)
      VALUES (?, ?)
    `);

    insertDefault.run('rate_mode_enabled', 'true');
    insertDefault.run('rate_scale', '5stars');
    insertDefault.run('rate_show_criteria', 'true');
    insertDefault.run('rate_auto_show_columns', 'true');
    insertDefault.run('rate_show_media_controls', 'true');
  },
};
