/**
 * CLI Runner for MusicBrainz Streaming World Catalog Sync
 *
 * Usage:
 *   npm run sync:mb -- artist                     # Download & ingest latest CC0 artist dump
 *   npm run sync:mb -- release-group              # Download & ingest latest CC0 album dump
 *   npm run sync:mb -- recording --limit 250000   # Sample/cap track ingest
 *   npm run sync:mb -- artist /path/to/artist.tar.xz
 */
import { initCatalogDb, runMusicBrainzDumpImport } from '../catalogDb';
import { getMbImportProgress, type MbEntityDataset } from './musicbrainzDump';

async function main() {
  const args = process.argv.slice(2);
  let dataset: MbEntityDataset = 'artist';
  let filePath: string | undefined;
  let limit: number | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === 'artist' || arg === 'release-group' || arg === 'release' || arg === 'recording') {
      dataset = arg;
    } else if (arg === '--limit' && args[i + 1]) {
      limit = Number(args[++i]);
    } else if (!arg.startsWith('--')) {
      filePath = arg;
    }
  }

  initCatalogDb();
  console.log(
    `[MB Sync] Starting ${dataset} import (${filePath ? `file: ${filePath}` : 'source: data.metabrainz.org LATEST'})${limit ? ` [limit=${limit}]` : ''}...`
  );

  const timer = setInterval(() => {
    const p = getMbImportProgress();
    if (p.phase === 'downloading' || p.phase === 'ingesting' || p.phase === 'rebuilding_fts') {
      console.log(
        `[MB Sync] phase=${p.phase} processed=${p.rowsProcessed} written=${p.rowsInsertedOrUpdated} speed=${p.rowsPerSec}/s`
      );
    }
  }, 5000);

  try {
    const res = await runMusicBrainzDumpImport({ dataset, filePath, limit });
    clearInterval(timer);
    console.log(
      `[MB Sync] Complete! dataset=${res.dataset} written=${res.rowsWritten} skipped=${res.rowsSkipped} total=${res.durationMs}ms (ftsRebuild=${res.ftsRebuildMs}ms)`
    );
  } catch (err) {
    clearInterval(timer);
    console.error('[MB Sync] Failed:', err);
    process.exit(1);
  }
}

main();
