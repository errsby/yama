/**
 * Standalone World Harvester CLI (concurrent persistent enrichment + WAL checkpoints + heartbeat bridge)
 *
 * Usage:
 *   npm run harvest:fast
 *   npm run harvest:fast -- --concurrency 3 --interval 500 --album-details 5
 */
import { setSetting } from '../db';
import {
  flushCatalogPersistence,
  getCatalogEnricherStatus,
  initCatalogDb,
  startCatalogEnricher,
  stopCatalogEnricher,
} from '../catalogDb';

async function main() {
  const args = process.argv.slice(2);
  let concurrency = 2;
  let intervalMs = 1200;
  let albumDetailsLimit = 3;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--concurrency' && args[i + 1]) concurrency = Number(args[++i]);
    if (args[i] === '--interval' && args[i + 1]) intervalMs = Number(args[++i]);
    if (args[i] === '--album-details' && args[i + 1]) albumDetailsLimit = Number(args[++i]);
  }

  initCatalogDb();
  const initial = startCatalogEnricher({ concurrency, intervalMs, albumDetailsLimit });
  console.log(
    `[Fast Harvest] Started (${initial.concurrency}x parallel, ${initial.intervalMs}ms interval, albumDetails=${albumDetailsLimit}). Prior progress: ${initial.artistsProcessed} artists, +${initial.albumsAdded} albums, +${initial.tracksAdded} tracks.`
  );

  const writeHeartbeat = () => {
    try {
      const st = getCatalogEnricherStatus();
      setSetting(
        'catalog_enricher_heartbeat_json',
        JSON.stringify({ ...st, pid: process.pid, heartbeatAt: Date.now() })
      );
    } catch {}
  };
  writeHeartbeat();

  const hbTimer = setInterval(writeHeartbeat, 2500);
  const logTimer = setInterval(() => {
    const st = getCatalogEnricherStatus();
    console.log(
      `[Fast Harvest] artists=${st.artistsProcessed} filled=${st.rowsFilled} +albums=${st.albumsAdded} +tracks=${st.tracksAdded} errors=${st.errorsCount} active=${st.currentArtist || 'idle'}`
    );
  }, 5000);

  const shutdown = () => {
    clearInterval(hbTimer);
    clearInterval(logTimer);
    const finalSt = stopCatalogEnricher();
    try {
      setSetting(
        'catalog_enricher_heartbeat_json',
        JSON.stringify({ ...finalSt, running: false, pid: process.pid, heartbeatAt: Date.now() })
      );
    } catch {}
    flushCatalogPersistence(true);
    console.log(
      `[Fast Harvest] Flushed WAL & saved cursor cleanly (artists=${finalSt.artistsProcessed}, +albums=${finalSt.albumsAdded}, +tracks=${finalSt.tracksAdded}).`
    );
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main();
