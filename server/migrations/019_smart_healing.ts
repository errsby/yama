import type { Migration } from './types';

/**
 * Smart healing (server/heal/): one queue of jobs that fix missing content across the service, the log of
 * every change they made (so each one can be audited and reverted), values healed for library items that
 * are never written into library rows, flags (duplicates: found, never merged) and user reports.
 *
 * The art healer's queue (art_assets, 018) is carried over: its queued rows become art jobs. art_assets
 * itself stays the store of found artwork, as before.
 */
export const migration019: Migration = {
  id: '019_smart_healing',
  description: 'Smart healing: one job queue, change log, healed values, flags and problem reports',
  up: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS heal_jobs (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        need TEXT NOT NULL,
        -- queued | fixed | none | held (waits for catalogue writes) | dry (dry run) | reverted
        status TEXT NOT NULL DEFAULT 'queued',
        priority INTEGER NOT NULL DEFAULT 2, -- 0 user report, 1 on screen, 2 background scan
        trigger TEXT NOT NULL DEFAULT 'scan',
        tries INTEGER NOT NULL DEFAULT 0,
        result TEXT,
        note TEXT NOT NULL DEFAULT '',
        requested_at TEXT NOT NULL,
        next_try_at TEXT NOT NULL,
        checked_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_heal_jobs_queue ON heal_jobs(status, priority, next_try_at);
      CREATE INDEX IF NOT EXISTS idx_heal_jobs_kind ON heal_jobs(kind, status);

      CREATE TABLE IF NOT EXISTS heal_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_key TEXT NOT NULL,
        kind TEXT NOT NULL,
        target_db TEXT NOT NULL,      -- app | catalog
        target_table TEXT NOT NULL,
        target_id TEXT NOT NULL,
        field TEXT NOT NULL,
        op TEXT NOT NULL,             -- set | insert-album | add-track | art | value | flag
        from_value TEXT,
        to_value TEXT,
        source TEXT NOT NULL,
        confidence REAL NOT NULL,
        trigger TEXT NOT NULL,
        dry_run INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        reverted_at TEXT,
        reverted_by TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_heal_log_job ON heal_log(job_key);
      CREATE INDEX IF NOT EXISTS idx_heal_log_target ON heal_log(target_db, target_table, target_id);

      CREATE TABLE IF NOT EXISTS heal_values (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        value TEXT NOT NULL,
        source TEXT NOT NULL,
        confidence REAL NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS heal_flags (
        key TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        target TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS heal_reports (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target TEXT NOT NULL,
        reason TEXT NOT NULL,
        details TEXT NOT NULL DEFAULT '',
        job_keys TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'queued', -- queued | fixed | none | noted | review
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_heal_reports_user ON heal_reports(user_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_heal_reports_status ON heal_reports(status);
    `);
    const hasArt = db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'art_assets'").get();
    if (hasArt) {
      db.exec(`
        INSERT OR IGNORE INTO heal_jobs (key, kind, need, status, priority, trigger, tries, requested_at, next_try_at, created_at)
          SELECT 'art:' || key, 'art',
                 json_object('kind', 'art', 'target', kind, 'artist', artist, 'album', album),
                 'queued', 1, 'render', tries, requested_at, next_try_at, created_at
            FROM art_assets WHERE status = 'queued';
      `);
    }
  },
};
