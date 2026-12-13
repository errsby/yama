/**
 * Database Integrity Verification & Self-Repair Engine (fmsort.db + catalog.db + user-media).
 * Each step is synchronous and can block for minutes on the live catalog: the server must go through
 * catalogJobRunner.ts (child process), never call this directly.
 * Runs step-by-step diagnostics and automatically repairs fixable inconsistencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Database } from 'bun:sqlite';
import { DEFAULT_USER_ID, db as defaultLibraryDb } from './db';
import { catalogDb as defaultCatalogDb, initCatalogDb, logSyncJob } from './catalogDb';
import { deleteCatalogRow } from './catalogWrite';
import { USER_MEDIA_DIR } from './userMedia';

export interface IntegrityCheckItem {
  id: string;
  label: string;
  status: 'ok' | 'repaired' | 'warning' | 'error';
  detail: string;
  repairedCount: number;
}

export interface IntegrityProgress {
  running: boolean;
  deep: boolean;
  stepIndex: number;
  totalSteps: number;
  percent: number;
  currentStep: string;
  healthy: boolean;
  issuesFound: number;
  repairsApplied: number;
  checks: IntegrityCheckItem[];
  startedAt: number | null;
  finishedAt: number | null;
  durationMs: number;
  error: string | null;
}

const TOTAL_STEPS = 6;

const liveIntegrity: IntegrityProgress = {
  running: false,
  deep: false,
  stepIndex: 0,
  totalSteps: TOTAL_STEPS,
  percent: 0,
  currentStep: 'Idle',
  healthy: true,
  issuesFound: 0,
  repairsApplied: 0,
  checks: [],
  startedAt: null,
  finishedAt: null,
  durationMs: 0,
  error: null,
};

export function getIntegrityStatus(): IntegrityProgress {
  return {
    ...liveIntegrity,
    checks: liveIntegrity.checks.map(c => ({ ...c })),
  };
}

function yieldTick(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 10));
}

function pushCheck(item: IntegrityCheckItem) {
  liveIntegrity.checks.push(item);
  if (item.status === 'repaired') {
    liveIntegrity.issuesFound += Math.max(1, item.repairedCount);
    liveIntegrity.repairsApplied += Math.max(1, item.repairedCount);
  } else if (item.status === 'warning' || item.status === 'error') {
    liveIntegrity.issuesFound += 1;
    if (item.status === 'error') liveIntegrity.healthy = false;
  }
}

export async function runDatabaseIntegrityCheckAndRepair(options?: {
  deep?: boolean;
  libraryDb?: Database;
  catalogDb?: Database;
  mediaDir?: string;
  skipSyncJobLog?: boolean;
  onProgress?: (progress: IntegrityProgress) => void;
}): Promise<IntegrityProgress> {
  if (liveIntegrity.running && !options?.libraryDb && !options?.catalogDb) {
    throw new Error('An integrity verification job is already running');
  }

  const deep = Boolean(options?.deep);
  const libDb = options?.libraryDb ?? defaultLibraryDb;
  const catDb = options?.catalogDb ?? defaultCatalogDb;
  const mediaDir = options?.mediaDir ?? USER_MEDIA_DIR;
  if (!options?.catalogDb) initCatalogDb();

  const startedAt = Date.now();
  Object.assign(liveIntegrity, {
    running: true,
    deep,
    stepIndex: 0,
    totalSteps: TOTAL_STEPS,
    percent: 0,
    currentStep: 'Starting integrity verification...',
    healthy: true,
    issuesFound: 0,
    repairsApplied: 0,
    checks: [],
    startedAt,
    finishedAt: null,
    durationMs: 0,
    error: null,
  });

  const advance = async (stepIndex: number, label: string) => {
    liveIntegrity.stepIndex = stepIndex;
    liveIntegrity.percent = Math.min(99, Math.round(((stepIndex - 1) / TOTAL_STEPS) * 100));
    liveIntegrity.currentStep = label;
    options?.onProgress?.(getIntegrityStatus());
    await yieldTick();
  };

  try {
    // 1. WAL Checkpoint
    await advance(1, 'Checkpointing SQLite WAL journals...');
    try {
      const libWal = libDb.query('PRAGMA wal_checkpoint(PASSIVE)').get() as any;
      const catWal = catDb.query('PRAGMA wal_checkpoint(PASSIVE)').get() as any;
      pushCheck({
        id: 'wal_checkpoint',
        label: 'WAL Journal Checkpoint',
        status: 'ok',
        detail: `Library WAL (busy=${libWal?.busy ?? 0}, ckpt=${libWal?.checkpointed ?? 0}/${libWal?.log ?? 0}); Catalog WAL (busy=${catWal?.busy ?? 0}, ckpt=${catWal?.checkpointed ?? 0}/${catWal?.log ?? 0})`,
        repairedCount: 0,
      });
    } catch (err: any) {
      pushCheck({
        id: 'wal_checkpoint',
        label: 'WAL Journal Checkpoint',
        status: 'warning',
        detail: err?.message || 'WAL checkpoint skipped',
        repairedCount: 0,
      });
    }

    // 2. SQLite Structural B-Tree & Index Check
    await advance(2, deep ? 'Running deep SQLite B-tree integrity_check...' : 'Running SQLite structural quick_check...');
    const libPragma = libDb.query('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
    const libOk = libPragma.length === 1 && libPragma[0]?.integrity_check === 'ok';
    const catCheckName = deep ? 'integrity_check' : 'quick_check';
    const catPragma = catDb.query(`PRAGMA ${catCheckName}`).all() as any[];
    const catFirstVal = catPragma[0] ? Object.values(catPragma[0])[0] : '';
    let catOk = catPragma.length === 1 && catFirstVal === 'ok';

    let btreeRepaired = 0;
    let catRepairError = '';
    let finalLibOk = libOk;
    if (!libOk) {
      try {
        libDb.exec('REINDEX;');
        const recheck = libDb.query('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
        if (recheck.length === 1 && recheck[0]?.integrity_check === 'ok') {
          finalLibOk = true;
          btreeRepaired++;
        }
      } catch {}
    }
    if (!catOk) {
      try {
        const catErrText = catPragma.map(r => Object.values(r).join(' ')).join(' | ');
        if (catErrText.includes('fts5:') || catErrText.includes('fts_')) {
          const ftsTables = ['fts_artists', 'fts_albums', 'fts_recordings'];
          const mentioned = ftsTables.filter(t => catErrText.includes(t));
          const targets = mentioned.length > 0 ? mentioned : ftsTables;
          for (const t of targets) {
            catDb.exec(`INSERT INTO ${t}(${t}) VALUES ('rebuild');`);
          }
        } else {
          // Reindex standard B-tree indexes (FTS tables are handled above and in step 4)
          const stdIndexes = catDb
            .query("SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND tbl_name NOT LIKE 'fts_%'")
            .all() as Array<{ name: string }>;
          for (const idx of stdIndexes) {
            catDb.exec(`REINDEX "${idx.name.replace(/"/g, '""')}";`);
          }
        }
        const recheck = catDb.query(`PRAGMA ${catCheckName}`).all() as any[];
        const reVal = recheck[0] ? Object.values(recheck[0])[0] : '';
        if (recheck.length === 1 && reVal === 'ok') {
          catOk = true;
          btreeRepaired++;
        } else {
          catRepairError = `still failing after repair: ${String(reVal)}`;
        }
      } catch (err: any) {
        catRepairError = `repair failed: ${err?.message || err}`;
      }
    }

    pushCheck({
      id: 'sqlite_btree',
      label: `SQLite B-Tree (${deep ? 'Deep' : 'Quick'})`,
      status: finalLibOk && catOk ? (btreeRepaired > 0 ? 'repaired' : 'ok') : 'error',
      detail:
        finalLibOk && catOk
          ? btreeRepaired > 0
            ? `Rebuilt ${btreeRepaired} damaged B-tree index set(s) and verified OK`
            : 'fmsort.db and catalog.db structural checks passed (ok)'
          : `Integrity failure: lib=${libPragma.map(r => r.integrity_check).join(', ')} cat=${String(catFirstVal)}${catRepairError ? ` (${catRepairError})` : ''}`,
      repairedCount: btreeRepaired,
    });

    // 3. Foreign Keys, Tenant Ownership & Orphan Repair (fmsort.db)
    await advance(3, 'Verifying ownership, foreign keys & orphan nodes/tracks...');
    let relationalRepairs = 0;
    const repairMessages: string[] = [];

    const orphanTracks = libDb
      .query('SELECT COUNT(*) AS c FROM tracks WHERE node_id NOT IN (SELECT id FROM nodes)')
      .get() as any;
    const orphanTrackCnt = Number(orphanTracks?.c || 0);
    if (orphanTrackCnt > 0) {
      libDb.prepare('DELETE FROM tracks WHERE node_id NOT IN (SELECT id FROM nodes)').run();
      relationalRepairs += orphanTrackCnt;
      repairMessages.push(`removed ${orphanTrackCnt} dangling track(s)`);
    }

    const orphanNodes = libDb
      .query('SELECT COUNT(*) AS c FROM nodes WHERE parent_id IS NOT NULL AND parent_id NOT IN (SELECT id FROM nodes)')
      .get() as any;
    const orphanNodeCnt = Number(orphanNodes?.c || 0);
    if (orphanNodeCnt > 0) {
      libDb
        .prepare('UPDATE nodes SET parent_id = NULL WHERE parent_id IS NOT NULL AND parent_id NOT IN (SELECT id FROM nodes)')
        .run();
      relationalRepairs += orphanNodeCnt;
      repairMessages.push(`reparented ${orphanNodeCnt} orphaned node(s) to root`);
    }

    const defaultSpaceRow = libDb.query('SELECT id FROM spaces ORDER BY sort_order ASC, rowid ASC LIMIT 1').get() as { id: string } | null;
    if (defaultSpaceRow?.id) {
      const badSpaceNodes = Number(
        (libDb.query('SELECT COUNT(*) AS c FROM nodes WHERE space_id IS NOT NULL AND space_id NOT IN (SELECT id FROM spaces)').get() as any)?.c || 0
      );
      if (badSpaceNodes > 0) {
        libDb
          .prepare('UPDATE nodes SET space_id = ? WHERE space_id IS NOT NULL AND space_id NOT IN (SELECT id FROM spaces)')
          .run(defaultSpaceRow.id);
        relationalRepairs += badSpaceNodes;
        repairMessages.push(`reassigned ${badSpaceNodes} node(s) with missing space`);
      }
    }

    const nullSpaces = (libDb.query('SELECT COUNT(*) AS c FROM spaces WHERE user_id IS NULL').get() as any)?.c || 0;
    const nullNodes = (libDb.query('SELECT COUNT(*) AS c FROM nodes WHERE user_id IS NULL').get() as any)?.c || 0;
    const nullTracks = (libDb.query('SELECT COUNT(*) AS c FROM tracks WHERE user_id IS NULL').get() as any)?.c || 0;
    const nullTotal = Number(nullSpaces) + Number(nullNodes) + Number(nullTracks);
    if (nullTotal > 0) {
      libDb.transaction(() => {
        libDb.prepare('UPDATE spaces SET user_id = ? WHERE user_id IS NULL').run(DEFAULT_USER_ID);
        libDb.prepare('UPDATE nodes SET user_id = ? WHERE user_id IS NULL').run(DEFAULT_USER_ID);
        libDb.prepare('UPDATE tracks SET user_id = ? WHERE user_id IS NULL').run(DEFAULT_USER_ID);
      })();
      relationalRepairs += nullTotal;
      repairMessages.push(`claimed ${nullTotal} NULL user_id row(s)`);
    }

    const fkIssues = libDb.query('PRAGMA foreign_key_check').all() as any[];
    pushCheck({
      id: 'relational_orphans',
      label: 'Ownership & Orphan Check',
      status: fkIssues.length > 0 ? 'warning' : relationalRepairs > 0 ? 'repaired' : 'ok',
      detail:
        fkIssues.length > 0
          ? `${fkIssues.length} foreign key violation(s) remaining${repairMessages.length ? `; ${repairMessages.join(', ')}` : ''}`
          : relationalRepairs > 0
          ? `Auto-repaired: ${repairMessages.join(', ')}`
          : 'Zero orphaned nodes, dangling tracks, or FK violations',
      repairedCount: relationalRepairs,
    });

    // 4. FTS5 Parity, Triggers & Index Rebuild (BEFORE catalog table writes so triggers never fail on stale FTS rows)
    await advance(4, 'Checking FTS5 search index parity & triggers...');
    let ftsRepaired = 0;
    const ftsDetails: string[] = [];

    // The compact catalog's search indexes are kept in step by the write code (no triggers). A quick run checks
    // that each index answers; a deep run compares every entry with its table.
    const ftsPairs: Array<{ base: string; fts: string; probeToken: string }> = [
      { base: 'artists', fts: 'fts_artists', probeToken: 'a*' },
      { base: 'albums', fts: 'fts_albums', probeToken: 'a*' },
      { base: 'recordings', fts: 'fts_recordings', probeToken: 'a*' },
    ];

    for (const pair of ftsPairs) {
      let needsRebuild = false;
      let reason = '';
      try {
        catDb.query(`SELECT rowid FROM ${pair.fts} WHERE ${pair.fts} MATCH ? LIMIT 1`).all(pair.probeToken);
        if (deep) catDb.exec(`INSERT INTO ${pair.fts}(${pair.fts}, rank) VALUES ('integrity-check', 1);`);
      } catch (err: any) {
        needsRebuild = true;
        reason = String(err?.message || err).slice(0, 120);
      }

      if (needsRebuild) {
        catDb.exec(`INSERT INTO ${pair.fts}(${pair.fts}) VALUES ('rebuild');`);
        ftsRepaired++;
        ftsDetails.push(`rebuilt ${pair.fts} (${reason})`);
      }
    }

    pushCheck({
      id: 'fts5_parity',
      label: 'Search Index Health',
      status: ftsRepaired > 0 ? 'repaired' : 'ok',
      detail:
        ftsRepaired > 0
          ? `Self-repaired: ${ftsDetails.join('; ')}`
          : deep
            ? 'All 3 search indexes match their tables'
            : 'All 3 search indexes answer (deep scan compares every entry)',
      repairedCount: ftsRepaired,
    });

    // 5. Malformed JSON & Blank Stub Cleanup
    await advance(5, 'Validating JSON columns and blank catalog stubs...');
    let jsonRepairs = 0;
    const jsonDetails: string[] = [];

    const fixJsonCol = (targetDb: Database, table: string, col: string, fallback: string) => {
      const bad = targetDb
        .query(`SELECT COUNT(*) AS c FROM ${table} WHERE ${col} IS NULL OR json_valid(${col}) = 0`)
        .get() as any;
      const cnt = Number(bad?.c || 0);
      if (cnt > 0) {
        targetDb.prepare(`UPDATE ${table} SET ${col} = ? WHERE ${col} IS NULL OR json_valid(${col}) = 0`).run(fallback);
        jsonRepairs += cnt;
        jsonDetails.push(`${table}.${col} (${cnt})`);
      }
    };

    libDb.transaction(() => {
      fixJsonCol(libDb, 'nodes', 'review_tags', '[]');
      fixJsonCol(libDb, 'nodes', 'review_criteria', '{}');
      fixJsonCol(libDb, 'nodes', 'user_edited_fields', '[]');
      fixJsonCol(libDb, 'tracks', 'review_tags', '[]');
      fixJsonCol(libDb, 'tracks', 'user_edited_fields', '[]');
    })();

    // Compact catalog: a list column is NULL when empty, so only text that is not JSON is cleared
    const clearBadJson = (table: string, col: string) => {
      const res = catDb.query(`UPDATE ${table} SET ${col} = NULL WHERE ${col} IS NOT NULL AND json_valid(${col}) = 0`).run();
      if (res.changes > 0) {
        jsonRepairs += res.changes;
        jsonDetails.push(`${table}.${col} (${res.changes})`);
      }
    };
    catDb.transaction(() => {
      for (const col of ['styles_json', 'labels_json', 'aliases_json', 'socials_json', 'influences_json', 'instruments_json']) {
        clearBadJson('artists', col);
      }
      const stubs: Array<{ table: 'artists' | 'albums' | 'recordings'; label: string; sql: string }> = [
        { table: 'artists', label: 'blank artists', sql: "SELECT id FROM artists WHERE TRIM(name) = ''" },
        { table: 'albums', label: 'blank albums', sql: "SELECT id FROM albums WHERE TRIM(title) = ''" },
        { table: 'recordings', label: 'blank tracks', sql: "SELECT id FROM recordings WHERE TRIM(title) = ''" },
      ];
      for (const stub of stubs) {
        const ids = catDb.query(stub.sql).all() as Array<{ id: number }>;
        for (const { id } of ids) deleteCatalogRow(catDb, stub.table, id);
        if (ids.length > 0) {
          jsonRepairs += ids.length;
          jsonDetails.push(`${stub.label} (${ids.length})`);
        }
      }
    })();

    pushCheck({
      id: 'json_and_stubs',
      label: 'JSON Fields & Stub Hygiene',
      status: jsonRepairs > 0 ? 'repaired' : 'ok',
      detail: jsonRepairs > 0 ? `Repaired ${jsonDetails.join(', ')}` : 'All JSON fields valid; 0 empty stubs',
      repairedCount: jsonRepairs,
    });

    // 6. Local User Media Integrity (data/user-media/)
    await advance(6, 'Auditing local user media files & DB references...');
    let mediaRepairs = 0;
    const mediaMessages: string[] = [];

    const hasUserMediaTbl = Boolean(
      libDb.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_media'").get()
    );
    if (hasUserMediaTbl) {
      const mediaRows = libDb
        .query('SELECT id, user_id, kind, filename FROM user_media')
        .all() as Array<{ id: string; user_id: string; kind: string; filename: string }>;
      const activeFilenames = new Set<string>();

      for (const row of mediaRows) {
        const fullPath = path.join(mediaDir, row.filename);
        if (!fs.existsSync(fullPath)) {
          libDb.prepare('DELETE FROM user_media WHERE id = ?').run(row.id);
          if (row.kind === 'avatar') {
            libDb
              .prepare("UPDATE users SET avatar_url = '' WHERE id = ? AND avatar_url = ?")
              .run(row.user_id, `/api/media/user/${row.filename}`);
          }
          mediaRepairs++;
          mediaMessages.push(`removed dangling media row ${row.id}`);
        } else {
          activeFilenames.add(row.filename);
        }
      }

      if (fs.existsSync(mediaDir)) {
        for (const file of fs.readdirSync(mediaDir)) {
          if (!activeFilenames.has(file)) {
            try {
              fs.unlinkSync(path.join(mediaDir, file));
              mediaRepairs++;
              mediaMessages.push(`pruned orphan file ${file}`);
            } catch {}
          }
        }
      }
    }

    pushCheck({
      id: 'user_media',
      label: 'Local User Media Audit',
      status: mediaRepairs > 0 ? 'repaired' : 'ok',
      detail: mediaRepairs > 0 ? `Repaired: ${mediaMessages.join(', ')}` : 'All user media files and DB references consistent',
      repairedCount: mediaRepairs,
    });

    const finishedAt = Date.now();
    liveIntegrity.running = false;
    liveIntegrity.stepIndex = TOTAL_STEPS;
    liveIntegrity.percent = 100;
    liveIntegrity.currentStep = liveIntegrity.healthy
      ? liveIntegrity.repairsApplied > 0
        ? `Verified & auto-repaired ${liveIntegrity.repairsApplied} issue(s)`
        : 'All integrity checks passed'
      : 'Completed with unrecoverable errors';
    liveIntegrity.finishedAt = finishedAt;
    liveIntegrity.durationMs = finishedAt - startedAt;

    if (!options?.skipSyncJobLog && !options?.catalogDb) {
      try {
        logSyncJob({
          source: 'integrity-repair',
          summary: `${liveIntegrity.currentStep} (${liveIntegrity.durationMs}ms)`,
          itemsAdded: 0,
          itemsUpdated: liveIntegrity.repairsApplied,
          durationMs: liveIntegrity.durationMs,
          status: liveIntegrity.healthy ? 'completed' : 'error',
          error: liveIntegrity.checks
            .filter(c => c.status === 'error')
            .map(c => `${c.id}: ${c.detail}`)
            .join('; '),
        });
      } catch {}
    }

    return getIntegrityStatus();
  } catch (err: any) {
    const finishedAt = Date.now();
    liveIntegrity.running = false;
    liveIntegrity.healthy = false;
    liveIntegrity.error = err?.message || 'Integrity verification failed';
    liveIntegrity.currentStep = `Error: ${liveIntegrity.error}`;
    liveIntegrity.finishedAt = finishedAt;
    liveIntegrity.durationMs = finishedAt - startedAt;
    return getIntegrityStatus();
  }
}
