/**
 * Smart healing: database-level fixes to missing content, for everyone. See README.md in this folder.
 * Pages read local data only; whenever a gap is shown (or reported), a job finds the missing piece and
 * writes it where every page will see it. Online sources are used here and nowhere else to render.
 */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from '../db';
import { healEnabled } from './config';
import { scanLibraries } from './fill';
import { KINDS } from './kinds';
import { healContext, kickWorker, requestHeal, setHealCatalog } from './pipeline';
import './reports';

export { fillTreeHealed, scanLibraries } from './fill';
export { healNow, healStats, kickWorker, needKey, requestHeal, requeue, setHealCatalog, setOnlineSourcesForTests, settleHealForTests } from './pipeline';
export { createReport, listReports, ReportError, REPORT_REASONS } from './reports';
export { revertChange } from './changes';
export { healConfig, setHealSetting } from './config';

const SCAN_EVERY_MS = 10 * 60_000;
let started = false;

/** Starts the background side: resumes the queue after a restart, scans libraries now and then. */
export function startHealing(opts: { catalog?: Database | null; app?: Database } = {}): void {
  if (started) return;
  started = true;
  if (opts.catalog !== undefined) setHealCatalog(opts.catalog);
  const app = opts.app || defaultDb;
  const tick = () => {
    if (!healEnabled()) return;
    try {
      scanLibraries(app);
      // Kinds with their own schedule (new and charting releases): due ones get a low-priority job
      const ctx = healContext(app);
      for (const kind of KINDS) if (kind.scan && ctx.catalog) requestHeal(kind.scan(ctx, 20), 'scan', app);
      kickWorker(app);
    } catch (err) {
      console.warn('[heal] scan failed:', err);
    }
  };
  setTimeout(tick, 30_000);
  setInterval(tick, SCAN_EVERY_MS);
}
