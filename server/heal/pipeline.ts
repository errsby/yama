/**
 * Smart healing pipeline: detect -> dedupe -> prioritise -> resolve (local first, then online) ->
 * validate -> write with heal_log -> tell clients (they poll /api/heal for what they are waiting on).
 *
 * One job per item (heal_jobs.key), whatever asked for it. User reports go first, then what is on
 * someone's screen, then the background scan. One job runs at a time inside a global hourly budget, and
 * each online source has its own spacing and budget (limits.ts). The queue lives in the database, so it
 * survives restarts. Switches (kill switch, dry run, catalogue writes) are in config.ts.
 */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from '../db';
import { applyChanges, logDryRun, type LogMeta } from './changes';
import { catalogWritesAllowed, healDryRun, healEnabled } from './config';
import { kindById } from './kinds';
import { BudgetExhausted, deezerGet, hasBudget, LIMITS, setSpacingForTests, take } from './limits';
import { PRIORITY, type HealAnswer, type HealContext, type HealKind, type OnlineSources, type Resolution, type Trigger } from './types';

// ---------------------------------------------------------------- context

let catalog: Database | null = null;
let online: OnlineSources = { deezer: deezerGet };

/** The shared catalogue the catalogue kinds read and (when allowed) write. Set once at startup. */
export function setHealCatalog(db: Database | null): void {
  catalog = db;
}
/** Tests swap the online sources for fakes. */
export function setOnlineSourcesForTests(sources: OnlineSources | null): void {
  online = sources || { deezer: deezerGet };
  setSpacingForTests(!sources);
}

export function healContext(app: Database = defaultDb): HealContext {
  return { app, catalog, online };
}

/** Kinds whose fixes are catalogue writes only: their jobs wait (held) while catalogue writes are off. */
export const CATALOG_ONLY = new Set(['tracklist', 'releases', 'new-releases', 'links', 'namesakes', 'release-type']);

// ---------------------------------------------------------------- asking

interface JobRow {
  key: string;
  kind: string;
  need: string;
  status: string;
  priority: number;
  trigger: Trigger;
  tries: number;
  result: string | null;
  checked_at: string | null;
}

const ageDays = (iso: string | null) => (iso ? (Date.now() - new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`).getTime()) / 86_400_000 : Infinity);

function kindFor(raw: unknown): HealKind | null {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  // The art healer's old shape had kind 'artist' | 'album'
  if (o.kind === 'artist' || o.kind === 'album') return kindById.get('art') || null;
  return typeof o.kind === 'string' ? kindById.get(o.kind) || null : null;
}

/** The full job key for a need (kind prefix included), or '' when it cannot be keyed. */
export function needKey(raw: unknown, app: Database = defaultDb): string {
  const kind = kindFor(raw);
  if (!kind) return '';
  const need = kind.normalize(raw, healContext(app));
  const k = need ? kind.key(need) : '';
  return k ? `${kind.id}:${k}` : '';
}

function enqueue(app: Database, key: string, kind: string, need: unknown, trigger: Trigger): void {
  const priority = PRIORITY[trigger];
  app
    .prepare(
      `INSERT INTO heal_jobs (key, kind, need, status, priority, trigger, tries, requested_at, next_try_at, created_at)
       VALUES (?, ?, ?, 'queued', ?, ?, 0, datetime('now'), datetime('now'), datetime('now'))
       ON CONFLICT(key) DO UPDATE SET
         need = excluded.need,
         status = CASE WHEN heal_jobs.status IN ('queued', 'held') THEN heal_jobs.status ELSE 'queued' END,
         tries = CASE WHEN heal_jobs.status IN ('queued', 'held') THEN heal_jobs.tries ELSE 0 END,
         priority = MIN(heal_jobs.priority, excluded.priority),
         trigger = CASE WHEN excluded.priority < heal_jobs.priority THEN excluded.trigger ELSE heal_jobs.trigger END,
         requested_at = datetime('now'),
         next_try_at = CASE WHEN excluded.priority < 2 AND heal_jobs.status IN ('queued') THEN MIN(heal_jobs.next_try_at, datetime('now')) WHEN heal_jobs.status IN ('queued', 'held') THEN heal_jobs.next_try_at ELSE datetime('now') END`
    )
    .run(key, kind, JSON.stringify({ $n: need }), priority, trigger); // already normalized: used as is
}

/**
 * What is known about each need, queueing a job for anything missing (deduped by key). Synchronous and
 * cheap: only local reads. Answers: fixed (with a value where the kind has one), none (nothing to be
 * found for now), held (a fix waits for catalogue writes), pending (a job is on it: ask again later).
 */
export function requestHeal(rawItems: unknown, trigger: Trigger = 'render', app: Database = defaultDb): HealAnswer[] {
  const items = Array.isArray(rawItems) ? rawItems : [];
  const ctx = healContext(app);
  const enabled = healEnabled();
  let queued = false;
  const out = items.map((raw): HealAnswer => {
    const kind = kindFor(raw);
    if (!kind) return { status: 'none' };
    const need = kind.normalize(raw, ctx);
    const short = need ? kind.key(need) : '';
    if (!need || !short) return { status: 'none' };
    const key = `${kind.id}:${short}`;
    const known = kind.answer?.(need, ctx);
    if (known) return known;
    // Nothing missing: a page can stop asking, but a reporter is told the truth (nothing was changed)
    if (kind.detect && !kind.detect(need, ctx)) return trigger === 'report' ? { status: 'none', checked: true } : { status: 'fixed' };
    const row = app.query('SELECT status, result, checked_at FROM heal_jobs WHERE key = ?').get(key) as Pick<JobRow, 'status' | 'result' | 'checked_at'> | null;
    if (row) {
      const value = row.result ? (JSON.parse(row.result) as { value?: unknown }).value : undefined;
      if (row.status === 'queued') {
        if (trigger !== 'scan') enqueue(app, key, kind.id, need, trigger); // moves it up the queue
        queued = true;
        return { status: 'pending' };
      }
      // A fix the page says is wrong again (a picture that stopped loading) gets a fresh look, even when the
      // last job was held for catalogue writes: the part it can write for everyone should not wait on that
      const stale = (row.status === 'fixed' || row.status === 'held') && Boolean(kind.isStale?.(need, value, ctx));
      if (row.status === 'held') {
        if (!stale) return { status: 'held' };
        // enqueue keeps held jobs held (they wait for catalogue writes): this one is wanted again now
        app.prepare("UPDATE heal_jobs SET status = 'queued', tries = 0, next_try_at = datetime('now') WHERE key = ? AND status = 'held'").run(key);
      }
      // An undone fix is not redone by itself; a user report is someone asking again on purpose
      if (row.status === 'reverted' && trigger !== 'report') return { status: 'none' };
      if (row.status === 'dry') return { status: 'none' };
      const days = kind.cooldownFor?.(need) ?? kind.cooldownDays;
      const cooldown = row.status === 'fixed' ? days.fixed : days.none;
      // A user report always gets a fresh look, and so does a fix the page says is wrong again
      if (trigger !== 'report' && !stale && ageDays(row.checked_at) < cooldown) return row.status === 'fixed' ? { status: 'fixed', ...(value !== undefined ? { value } : {}) } : { status: 'none' };
    }
    if (!enabled) return { status: 'none' };
    enqueue(app, key, kind.id, need, trigger);
    queued = true;
    return { status: 'pending' };
  });
  if (queued) kickWorker(app);
  return out;
}

// ---------------------------------------------------------------- the worker

let running = false;
const reportHooks: Array<(jobKey: string, status: string, app: Database) => void> = [];
/** Called after each job ends (reports.ts tells reporters). */
export function onJobDone(hook: (jobKey: string, status: string, app: Database) => void): void {
  reportHooks.push(hook);
}

/**
 * Ends a job. `review`: nothing was changed, it waits on the review list in the curator panel. `said` is the
 * sentence the reporter gets when the kind can say more than fixed / not fixed.
 */
function finish(app: Database, key: string, status: 'fixed' | 'none' | 'held' | 'dry' | 'review', note: string, value?: unknown, said?: string): void {
  const result = value === undefined && !said ? null : JSON.stringify({ ...(value !== undefined ? { value } : {}), ...(said ? { said } : {}) });
  app
    .prepare(`UPDATE heal_jobs SET status = ?, note = ?, result = ?, tries = tries + 1, checked_at = datetime('now') WHERE key = ?`)
    .run(status, note.slice(0, 300), result, key);
  for (const h of reportHooks) {
    try {
      h(key, status, app);
    } catch (err) {
      console.warn('[heal] report hook failed:', err);
    }
  }
}

/**
 * The value clients get for a fixed need. Only a kind's own valueOf counts: every object inherits
 * Object.prototype.valueOf, which would hand out the kind itself.
 */
const valueFor = (kind: HealKind, need: unknown, res: Resolution): unknown =>
  Object.prototype.hasOwnProperty.call(kind, 'valueOf') ? kind.valueOf!(need, res) : undefined;

/** Runs one job. Exported for the self-healing cover endpoint and tests. */
export async function runJob(app: Database, row: JobRow): Promise<string> {
  const kind = kindById.get(row.kind);
  if (!kind) {
    finish(app, row.key, 'none', 'unknown kind');
    return 'none';
  }
  const ctx = healContext(app);
  const stored = JSON.parse(row.need);
  // Needs queued by requestHeal are stored normalized ({ $n }); older rows (the art queue) are raw
  const need = stored && typeof stored === 'object' && '$n' in stored ? stored.$n : kind.normalize(stored, ctx);
  if (!need) {
    finish(app, row.key, 'none', 'need no longer makes sense');
    return 'none';
  }
  if (kind.detect && !kind.detect(need, ctx)) {
    // Filled meanwhile (another job, an import): it is there now. A reporter hears that nothing needed doing.
    if (row.trigger === 'report') {
      finish(app, row.key, 'none', 'already complete', undefined, 'Looked into it: nothing looks missing now.');
      return 'none';
    }
    finish(app, row.key, 'fixed', 'already complete');
    return 'fixed';
  }
  const dryRun = healDryRun();
  const writes = catalogWritesAllowed();
  if (CATALOG_ONLY.has(kind.id) && !writes && !dryRun) {
    // Nothing could be written: keep the online budget for jobs that can finish
    app.prepare("UPDATE heal_jobs SET status = 'held', note = 'waits for catalogue writes' WHERE key = ?").run(row.key);
    return 'held';
  }
  try {
    const res = await kind.resolve(need, ctx);
    if (!res) {
      finish(app, row.key, 'none', 'nothing found');
      return 'none';
    }
    const verdict = kind.validate(need, res, ctx);
    if (!verdict.ok) {
      finish(app, row.key, 'none', `rejected: ${verdict.reason || 'failed checks'}`, undefined, verdict.said);
      return 'none';
    }
    const changes = kind.plan(need, res, ctx);
    if (changes.length === 0 && !dryRun) {
      // Looked, and nothing was missing or wrong: not a fix, and the reporter is told so
      finish(app, row.key, 'none', `nothing to change (${res.source})`, valueFor(kind, need, res), kind.said?.(need, res, 'fixed') || 'Looked into it: nothing needed changing.');
      return 'none';
    }
    const meta: LogMeta = { jobKey: row.key, kind: kind.id, source: res.source, confidence: verdict.confidence, trigger: row.trigger, dryRun };
    const value = valueFor(kind, need, res);
    if (dryRun) {
      logDryRun(ctx, changes, meta);
      finish(app, row.key, 'dry', `dry run: ${changes.length} change(s) logged`, value);
      return 'dry';
    }
    const allowed = changes.filter(c => c.db === 'app' || writes);
    const withheld = changes.length - allowed.length;
    const applied = applyChanges(ctx, allowed, meta);
    if (withheld > 0) {
      finish(app, row.key, 'held', `${applied} applied, ${withheld} wait for catalogue writes`, value, kind.said?.(need, res, 'held'));
      return 'held';
    }
    // Flags change nothing anyone sees: the item waits for a person, and "fixed" would not be true
    if (changes.length > 0 && changes.every(c => c.op === 'flag')) {
      finish(app, row.key, 'review', `sent for review (${changes.length} flag(s))`, value, kind.said?.(need, res, 'review'));
      return 'review';
    }
    finish(app, row.key, 'fixed', `${applied} change(s) from ${res.source}`, value, kind.said?.(need, res, 'fixed'));
    return 'fixed';
  } catch (err) {
    if (err instanceof BudgetExhausted) {
      // A refusal is not a verdict, and not one of the item's tries
      const secs = Math.max(30, Math.ceil(err.retryInMs / 1000));
      app.prepare("UPDATE heal_jobs SET next_try_at = datetime('now', ?) WHERE key = ?").run(`+${secs} seconds`, row.key);
      return 'deferred';
    }
    const tries = row.tries + 1;
    if (tries >= (kind.maxTries ?? 5)) {
      finish(app, row.key, 'none', `gave up: ${String((err as Error)?.message || err).slice(0, 200)}`);
      return 'none';
    }
    app
      .prepare("UPDATE heal_jobs SET tries = ?, note = ?, next_try_at = datetime('now', ?) WHERE key = ?")
      .run(tries, String((err as Error)?.message || err).slice(0, 200), `+${tries * 15} minutes`, row.key);
    return 'retry';
  }
}

const NEXT_JOB = `SELECT key, kind, need, status, priority, trigger, tries, result, checked_at FROM heal_jobs
  WHERE status = 'queued' AND next_try_at <= datetime('now') ORDER BY priority ASC, next_try_at ASC, requested_at DESC LIMIT 1`;

async function work(app: Database): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (healEnabled()) {
      if (!hasBudget('jobs', LIMITS.jobs)) break; // the rest wait for the next hour (the scan tick restarts the worker)
      const next = app.query(NEXT_JOB).get() as JobRow | null;
      if (!next) break;
      await take('jobs', LIMITS.jobs);
      // Read again after the wait: a report may have moved it up (its trigger is what gets logged)
      const row = app.query(`${NEXT_JOB.split(' WHERE ')[0]} WHERE key = ? AND status = 'queued'`).get(next.key) as JobRow | null;
      if (row) await runJob(app, row);
    }
  } catch (err) {
    console.warn('[heal] worker stopped:', err);
  } finally {
    running = false;
  }
}

export function kickWorker(app: Database = defaultDb): void {
  void work(app);
}

/**
 * Asks for one need and waits (up to timeoutMs) for its job, moved to the front of the queue. For the
 * self-healing cover endpoint, which answers an <img> request (on-screen priority). Returns the answer as it stands then.
 */
export async function healNow(raw: unknown, timeoutMs = 8000, app: Database = defaultDb): Promise<HealAnswer> {
  const first = requestHeal([raw], 'render', app)[0] || { status: 'none' };
  if (first.status !== 'pending') return first;
  const key = needKey(raw, app);
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    await Bun.sleep(100);
    const row = app.query('SELECT status FROM heal_jobs WHERE key = ?').get(key) as { status: string } | null;
    if (!row || row.status !== 'queued') break;
  }
  return requestHeal([raw], 'render', app)[0] || { status: 'none' };
}

/** Runs the queue to the end (tests). */
export async function settleHealForTests(app: Database = defaultDb): Promise<void> {
  while (running) await Bun.sleep(20);
  await work(app);
}

/** Puts held jobs (after catalogue writes are allowed) and dry-run jobs (after a dry run) back in the queue. */
export function requeue(statuses: Array<'held' | 'dry'>, app: Database = defaultDb): number {
  const n = app.prepare(`UPDATE heal_jobs SET status = 'queued', next_try_at = datetime('now') WHERE status IN (${statuses.map(() => '?').join(', ')})`).run(...statuses).changes;
  if (n) kickWorker(app);
  return n;
}

export function healStats(app: Database = defaultDb) {
  const byKind: Record<string, Record<string, number>> = {};
  for (const r of app.query('SELECT kind, status, COUNT(*) AS n FROM heal_jobs GROUP BY kind, status').all() as any[]) {
    (byKind[r.kind] ||= {})[r.status] = r.n;
  }
  const log = app.query('SELECT COUNT(*) AS n, SUM(dry_run) AS dry, SUM(reverted_at IS NOT NULL) AS reverted FROM heal_log').get() as any;
  const reports = app.query('SELECT status, COUNT(*) AS n FROM heal_reports GROUP BY status').all() as any[];
  return { jobs: byKind, log: { changes: log.n || 0, dryRun: log.dry || 0, reverted: log.reverted || 0 }, reports: Object.fromEntries(reports.map(r => [r.status, r.n])) };
}
