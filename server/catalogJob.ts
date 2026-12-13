/**
 * Child process entry for heavy catalog.db maintenance (spawned by catalogJobRunner.ts).
 * bun:sqlite is synchronous, so these jobs must never run inside the HTTP server process.
 */
import os from 'node:os';
import { initCatalogDb, rebuildCatalogFtsIndex, runMusicBrainzDumpImport } from './catalogDb';
import { runDatabaseIntegrityCheckAndRepair } from './dbIntegrity';
import { onMbImportProgress } from './importers/musicbrainzDump';
import type { CatalogJobMessage, CatalogJobSpec } from './catalogJobRunner';

const send = (msg: CatalogJobMessage) => process.send?.(msg);

// Never outlive the server that is tracking this job.
process.on('disconnect', () => process.exit(1));

async function runJob(spec: CatalogJobSpec): Promise<unknown> {
  initCatalogDb();
  switch (spec.kind) {
    case 'integrity':
      return runDatabaseIntegrityCheckAndRepair({
        deep: spec.deep,
        onProgress: progress => send({ type: 'progress', progress }),
      });
    case 'rebuild-fts':
      return rebuildCatalogFtsIndex();
    case 'mb-import': {
      let lastPhase = '';
      let lastSentAt = 0;
      onMbImportProgress(progress => {
        const now = Date.now();
        if (progress.phase === lastPhase && now - lastSentAt < 500) return;
        lastPhase = progress.phase;
        lastSentAt = now;
        send({ type: 'progress', progress });
      });
      return runMusicBrainzDumpImport({ dataset: spec.dataset, filePath: spec.filePath, limit: spec.limit });
    }
  }
}

try {
  os.setPriority(10);
} catch {}

try {
  const result = await runJob(JSON.parse(process.argv[2] || '{}') as CatalogJobSpec);
  send({ type: 'done', result });
  process.exitCode = 0;
} catch (err: any) {
  console.error('[Catalog Job Error]', err);
  send({ type: 'error', error: err?.message || 'Catalog job failed' });
  process.exitCode = 1;
}
// Let the IPC message flush before exiting (the open IPC channel would otherwise keep us alive).
setTimeout(() => process.exit(), 100);
