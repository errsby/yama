/**
 * What the curator panel's Smart healing section shows and changes (server/controlRoutes.ts), and the
 * `bun run heal` CLI. Reading is for anyone who may open the panel; changing is for administrators.
 */
import type { Database } from 'bun:sqlite';
import { db as defaultDb } from '../db';
import { applyChanges, revertChange } from './changes';
import { catalogWritesAllowed, healConfig, healEnvLocks, setHealSetting } from './config';
import { weighArtists } from './kinds/duplicates';
import { settleReviewed } from './reports';
import { KINDS } from './kinds';
import { usage } from './limits';
import { healContext, healStats, kickWorker, requeue } from './pipeline';

export function healOverview(app: Database = defaultDb) {
  const queue = app
    .query(
      `SELECT key, kind, status, priority, trigger, tries, note, requested_at, next_try_at, checked_at FROM heal_jobs
        WHERE status IN ('queued', 'held') ORDER BY priority, next_try_at LIMIT 40`
    )
    .all();
  const recent = app
    .query(
      `SELECT key, kind, status, trigger, note, checked_at FROM heal_jobs WHERE checked_at IS NOT NULL
        ORDER BY checked_at DESC LIMIT 30`
    )
    .all();
  const log = app
    .query(
      `SELECT id, job_key, kind, target_db, target_table, target_id, field, op, from_value, to_value, source, confidence, trigger, dry_run, created_at, reverted_at
         FROM heal_log ORDER BY id DESC LIMIT 60`
    )
    .all();
  const reports = app
    .query(
      `SELECT r.id, r.target_type, r.target, r.reason, r.details, r.status, r.created_at, r.resolved_at, u.username
         FROM heal_reports r LEFT JOIN users u ON u.id = r.user_id ORDER BY r.created_at DESC LIMIT 30`
    )
    .all()
    .map((r: any) => ({ ...r, target: JSON.parse(r.target || '{}') }));
  const flags = app.query("SELECT key, kind, target, detail, status, created_at FROM heal_flags WHERE status = 'open' ORDER BY created_at DESC LIMIT 30").all();
  const lastHour = (app.query("SELECT COUNT(*) AS n FROM heal_log WHERE created_at > datetime('now', '-1 hour') AND dry_run = 0").get() as any).n;
  return {
    config: healConfig(),
    locked: healEnvLocks(),
    catalogAttached: Boolean(healContext(app).catalog),
    limits: usage(),
    kinds: KINDS.map(k => k.id),
    ...healStats(app),
    fixesLastHour: lastHour,
    queue,
    recent,
    log,
    reports,
    flags,
    review: reviewList(app),
  };
}

// ---------------------------------------------------------------- review list (duplicates)

const artistCard = (cat: Database, id: number) => {
  const a = cat.query('SELECT id, name, disambiguation, country, origin, deezer_id, fan_count, picture, mbid IS NOT NULL AS mb FROM artists WHERE id = ?').get(id) as any;
  if (!a) return null;
  const rel = cat.query('SELECT COUNT(*) AS n FROM albums WHERE artist = ?').get(id) as any;
  const titles = (cat.query('SELECT title FROM albums WHERE artist = ? ORDER BY date DESC LIMIT 4').all(id) as any[]).map(r => r.title);
  return { id: a.id, name: a.name, disambiguation: a.disambiguation || '', origin: a.origin || a.country || '', deezerId: a.deezer_id || null, fans: a.fan_count || 0, picture: a.picture || '', musicbrainz: Boolean(a.mb), releases: rel.n || 0, titles };
};

/** Possible duplicates waiting for a person: each pair with what tells them together or apart. */
export function reviewList(app: Database = defaultDb) {
  const cat = healContext(app).catalog;
  const rows = app.query("SELECT key, target, detail, created_at FROM heal_flags WHERE kind = 'duplicate' AND status = 'open' ORDER BY created_at DESC LIMIT 50").all() as any[];
  return rows.map(r => {
    const d = JSON.parse(r.detail || '{}') as { entity?: string; ids?: number[] };
    const ids = (d.ids || []).slice(0, 2);
    const entity = d.entity === 'album' ? 'album' : 'artist';
    const weighed = entity === 'artist' && cat && ids.length === 2 ? weighArtists(cat, ids[0]!, ids[1]!) : null;
    return {
      key: r.key,
      entity,
      createdAt: r.created_at,
      items: entity === 'artist' && cat ? ids.map(id => artistCard(cat, id)).filter(Boolean) : ids.map(id => ({ id })),
      keep: weighed?.keep ?? null,
      evidence: weighed?.evidence ?? null,
      canMerge: entity === 'artist',
    };
  });
}

const jobKeysFor = (entity: string, ids: number[]) => ids.map(id => `duplicate:${entity}:${id}`);

/** "Merge": the pair is one artist. Logged in heal_log like any fix, so `heal revert` takes it back. */
export function mergeReviewed(key: string, keepId: number | null, by: string, app: Database = defaultDb): string {
  const flag = app.query("SELECT detail, target FROM heal_flags WHERE key = ? AND kind = 'duplicate'").get(key) as any;
  if (!flag) throw new Error('That item is no longer on the review list');
  const d = JSON.parse(flag.detail || '{}') as { entity?: string; ids?: number[] };
  if (d.entity !== 'artist' || (d.ids || []).length !== 2) throw new Error('Only artists can be merged here');
  if (!catalogWritesAllowed()) throw new Error('Catalogue changes are switched off: switch them on first');
  const ctx = healContext(app);
  if (!ctx.catalog) throw new Error('No catalogue attached');
  const [a, b] = d.ids as [number, number];
  const weighed = weighArtists(ctx.catalog, a, b);
  if (!weighed) throw new Error('One of the artists is gone');
  const keep = keepId === a || keepId === b ? keepId : weighed.keep;
  const drop = keep === a ? b : a;
  const jobKey = String(flag.target || '').startsWith('artist:') ? `duplicate:${flag.target}` : jobKeysFor('artist', [a])[0]!;
  const applied = applyChanges(
    ctx,
    [{ op: 'merge-artist', db: 'catalog', from: drop, to: keep, flagKey: key, evidence: JSON.stringify({ ...weighed.evidence, decidedBy: by }) }],
    { jobKey, kind: 'duplicate', source: 'review', confidence: 1, trigger: 'admin', dryRun: false }
  );
  if (!applied) throw new Error('Nothing was merged: one of them was merged or changed meanwhile');
  settleReviewed(jobKeysFor('artist', [a, b]), 'fixed', 'Merged the duplicate profiles into one.', app);
  return `Merged artist ${drop} into ${keep}`;
}

/** "Not the same": the pair is two artists (or two releases). Never raised again. */
export function dismissReviewed(key: string, app: Database = defaultDb): string {
  const flag = app.query("SELECT detail FROM heal_flags WHERE key = ? AND kind = 'duplicate' AND status = 'open'").get(key) as any;
  if (!flag) throw new Error('That item is no longer on the review list');
  const d = JSON.parse(flag.detail || '{}') as { entity?: string; ids?: number[] };
  const entity = d.entity === 'album' ? 'album' : 'artist';
  app.prepare("UPDATE heal_flags SET status = 'dismissed' WHERE key = ?").run(key);
  settleReviewed(jobKeysFor(entity, d.ids || []), 'none', entity === 'artist' ? 'Looked into it: these are different artists who share a name.' : 'Looked into it: these are different releases.', app);
  return 'Marked as not the same';
}

export type HealSwitch = 'enabled' | 'dryRun' | 'catalogWrites';
const SETTING: Record<HealSwitch, 'heal_enabled' | 'heal_dry_run' | 'heal_catalog_writes'> = {
  enabled: 'heal_enabled',
  dryRun: 'heal_dry_run',
  catalogWrites: 'heal_catalog_writes',
};

/** Turns a switch on or off. Turning catalogue writes on runs the jobs that were held for them. */
export function setHealSwitch(name: HealSwitch, on: boolean, app: Database = defaultDb): { config: ReturnType<typeof healConfig>; requeued: number } {
  if (!(name in SETTING)) throw new Error('Unknown switch');
  if (healEnvLocks()[name]) throw new Error('This switch is set in the server’s environment (.env) and cannot be changed here');
  setHealSetting(SETTING[name], on);
  let requeued = 0;
  if (name === 'catalogWrites' && on) requeued = requeue(['held'], app);
  if (name === 'enabled' && on) kickWorker(app);
  return { config: healConfig(), requeued };
}

export function retryJobs(status: 'held' | 'dry' | 'none', app: Database = defaultDb): number {
  if (status === 'none') {
    const n = app.prepare("UPDATE heal_jobs SET status = 'queued', tries = 0, next_try_at = datetime('now') WHERE status = 'none'").run().changes;
    if (n) kickWorker(app);
    return n;
  }
  return requeue([status], app);
}

export function revertFix(logId: number, by: string, app: Database = defaultDb): string {
  return revertChange(healContext(app), logId, by);
}
