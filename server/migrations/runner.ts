import { Database } from 'bun:sqlite';
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import type { Migration } from './types';
import { migration001 } from './001_initial_schema';
import { migration002 } from './002_accounts_and_auth';
import { migration003 } from './003_cloud_sync_metadata';
import { migration004 } from './004_node_categories_and_system';
import { migration005 } from './005_system_items_and_play_log';
import { migration006 } from './006_rate_mode_reviews';
import { migration007 } from './007_rate_mode_defaults';
import { migration008 } from './008_curator_overrides';
import { migration009 } from './009_user_edited_and_curator_priority';
import { migration010 } from './010_multiuser_media_and_profile';
import { migration011 } from './011_media_wire_archive';
import { migration012 } from './012_service_roles_and_account_security';
import { migration013 } from './013_usernames_and_follows';
import { migration014 } from './014_social_safety_and_notifications';
import { migration015 } from './015_activity_events';
import { migration016 } from './016_taste_scores';
import { migration017 } from './017_user_levels';
import { migration018 } from './018_art_assets';
import { migration019 } from './019_smart_healing';
import { migration020 } from './020_reactions_and_sends';
import { migration021 } from './021_playback_matches';
import { migration022 } from './022_live_events';

export const allMigrations: Migration[] = [
  migration001,
  migration002,
  migration003,
  migration004,
  migration005,
  migration006,
  migration007,
  migration008,
  migration009,
  migration010,
  migration011,
  migration012,
  migration013,
  migration014,
  migration015,
  migration016,
  migration017,
  migration018,
  migration019,
  migration020,
  migration021,
  migration022,
];

export interface MigrationSummary {
  total: number;
  previouslyApplied: number;
  newlyApplied: string[];
}

export function runMigrations(dbInstance?: Database, dbPath = 'data/fmsort.db'): MigrationSummary {
  let db = dbInstance;
  let shouldClose = false;

  if (!db) {
    mkdirSync(dirname(dbPath), { recursive: true });
    db = new Database(dbPath, { create: true });
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    shouldClose = true;
  }

  // 1. Ensure migrations tracking table exists
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // 2. Fetch already applied migrations
  const appliedRows = db.query('SELECT name FROM schema_migrations ORDER BY id ASC').all() as { name: string }[];
  const appliedSet = new Set(appliedRows.map(r => r.name));

  const newlyApplied: string[] = [];

  // Staging shares the live database: it never changes the schema. A trial migration lands on main first.
  if (process.env.MIGRATIONS_LOCKED === 'true') {
    const pending = allMigrations.filter(m => !appliedSet.has(m.id)).map(m => m.id);
    if (pending.length) console.warn(`[Migrations] Locked (shared database): not applying ${pending.join(', ')}. Ship them from main first.`);
    else console.log(`[Migrations] Locked; schema is up to date (${appliedSet.size} migrations applied).`);
    if (shouldClose && db) db.close();
    return { total: allMigrations.length, previouslyApplied: appliedSet.size, newlyApplied: [] };
  }

  // 3. Run unapplied migrations in chronological order
  for (const m of allMigrations) {
    if (!appliedSet.has(m.id)) {
      console.log(`[Migrations] Applying ${m.id}: ${m.description}...`);
      
      const applyTx = db.transaction(() => {
        m.up(db!);
        db!.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(m.id);
      });

      applyTx();
      newlyApplied.push(m.id);
      console.log(`[Migrations] ✓ Successfully applied ${m.id}`);
    }
  }

  if (newlyApplied.length === 0) {
    console.log(`[Migrations] Schema is up to date (${appliedSet.size} migrations applied).`);
  } else {
    console.log(`[Migrations] Applied ${newlyApplied.length} new migration(s). Total applied: ${appliedSet.size + newlyApplied.length}.`);
  }

  const summary: MigrationSummary = {
    total: allMigrations.length,
    previouslyApplied: appliedSet.size,
    newlyApplied,
  };

  if (shouldClose && db) {
    db.close();
  }

  return summary;
}

// CLI direct execution
if (import.meta.main) {
  try {
    const targetPath = process.env.DB_PATH || 'data/fmsort.db';
    console.log(`[Migrations] Running migrations on ${targetPath}...`);
    runMigrations(undefined, targetPath);
    process.exit(0);
  } catch (err) {
    console.error('[Migrations] Migration failed:', err);
    process.exit(1);
  }
}
