/**
 * Runs heavy catalog.db maintenance in a child process so the HTTP event loop never blocks.
 *
 * Integrity checks, FTS5 rebuilds and MusicBrainz imports take minutes to hours on the 30GB+ catalog.
 * One job runs at a time; the harvester (which may be another process) pauses while a job is active.
 */
import path from 'node:path';
import { getMusicBrainzSyncStatus, setCatalogMaintenancePause } from './catalogDb';
import { getIntegrityStatus, type IntegrityProgress } from './dbIntegrity';
import type { MbEntityDataset, MbImportProgress } from './importers/musicbrainzDump';

export type CatalogJobSpec =
  | { kind: 'integrity'; deep: boolean }
  | { kind: 'rebuild-fts' }
  | { kind: 'mb-import'; dataset: MbEntityDataset; filePath?: string; limit?: number };

export type CatalogJobMessage =
  | { type: 'progress'; progress: IntegrityProgress | MbImportProgress }
  | { type: 'done'; result: unknown }
  | { type: 'error'; error: string };

const PAUSE_REFRESH_MS = 5000;
const PAUSE_TTL_MS = 20000;

let active: { kind: CatalogJobSpec['kind']; kill: () => void } | null = null;
let integrityStatus: IntegrityProgress = getIntegrityStatus();
let mbStatus: MbImportProgress = getMusicBrainzSyncStatus();

export function getActiveCatalogJob(): CatalogJobSpec['kind'] | null {
  return active?.kind ?? null;
}

export function getIntegrityJobStatus(): IntegrityProgress {
  return integrityStatus;
}

export function getMbImportJobStatus(): MbImportProgress {
  return mbStatus;
}

function refreshHarvesterPause(untilMs: number) {
  try {
    setCatalogMaintenancePause(untilMs);
  } catch (err: any) {
    console.warn('[Catalog Job] Could not update harvester pause:', err?.message);
  }
}

function runCatalogJob<T>(spec: CatalogJobSpec, onProgress?: (progress: any) => void): Promise<T> {
  if (active) return Promise.reject(new Error(`Another catalog job is already running (${active.kind})`));

  return new Promise<T>((resolve, reject) => {
    let outcome: CatalogJobMessage | null = null;

    const proc = Bun.spawn([process.execPath, 'run', path.join(import.meta.dir, 'catalogJob.ts'), JSON.stringify(spec)], {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, DISABLE_IN_PROCESS_ENRICHER: 'true' },
      ipc(msg: CatalogJobMessage) {
        if (msg.type === 'progress') onProgress?.(msg.progress);
        else outcome = msg;
      },
    });

    active = { kind: spec.kind, kill: () => proc.kill('SIGKILL') };
    refreshHarvesterPause(Date.now() + PAUSE_TTL_MS);
    const pauseTimer = setInterval(() => refreshHarvesterPause(Date.now() + PAUSE_TTL_MS), PAUSE_REFRESH_MS);

    void proc.exited.then((code: number) => {
      clearInterval(pauseTimer);
      active = null;
      refreshHarvesterPause(0);
      if (outcome?.type === 'done') resolve(outcome.result as T);
      else reject(new Error(outcome?.type === 'error' ? outcome.error : `Catalog job exited unexpectedly (code ${code})`));
    });
  });
}

/** SQLite rolls back an interrupted transaction from the WAL, so a hard kill is safe. */
export function killActiveCatalogJob() {
  if (!active) return;
  active.kill();
  refreshHarvesterPause(0);
}

export async function runIntegrityJob(deep: boolean): Promise<void> {
  const startedAt = Date.now();
  const job = runCatalogJob<IntegrityProgress>({ kind: 'integrity', deep }, p => {
    integrityStatus = p;
  });
  if (active?.kind === 'integrity') {
    integrityStatus = {
      ...integrityStatus,
      running: true,
      deep,
      stepIndex: 0,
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
    };
  }
  try {
    integrityStatus = await job;
  } catch (err: any) {
    const error = err?.message || 'Integrity verification failed';
    const finishedAt = Date.now();
    integrityStatus = {
      ...integrityStatus,
      running: false,
      healthy: false,
      error,
      currentStep: `Error: ${error}`,
      finishedAt,
      durationMs: finishedAt - startedAt,
    };
    throw err;
  }
}

export function runFtsRebuildJob(): Promise<{ durationMs: number }> {
  return runCatalogJob({ kind: 'rebuild-fts' });
}

export async function runMbImportJob(params: { dataset: MbEntityDataset; filePath?: string; limit?: number }): Promise<void> {
  const job = runCatalogJob({ kind: 'mb-import', ...params }, p => {
    mbStatus = p;
  });
  mbStatus = {
    ...mbStatus,
    running: true,
    dataset: params.dataset,
    source: params.filePath || 'data.metabrainz.org',
    phase: 'resolving',
    rowsProcessed: 0,
    rowsInsertedOrUpdated: 0,
    rowsSkipped: 0,
    rowsPerSec: 0,
    bytesProcessed: 0,
    totalBytes: 0,
    percent: 0,
    startedAt: Date.now(),
    finishedAt: null,
    error: null,
  };
  try {
    await job;
    mbStatus = { ...mbStatus, running: false };
  } catch (err: any) {
    mbStatus = {
      ...mbStatus,
      running: false,
      phase: 'error',
      error: err?.message || 'MusicBrainz sync failed',
      finishedAt: Date.now(),
    };
    throw err;
  }
}
