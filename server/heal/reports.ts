/**
 * "Report a problem" on artist, album and track pages. A report queues the matching heal jobs at the top
 * of the queue and tells the reporter how it went through their notifications: queued, then fixed or
 * couldn't fix. Reports are kept (heal_reports) whether or not a job could act on them.
 */
import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { db as defaultDb } from '../db';
import { createNotification } from '../socialSafety';
import { needKey, onJobDone, requestHeal } from './pipeline';

export const REPORT_REASONS = ['missing-tracks', 'wrong-art', 'wrong-info', 'duplicate', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface ReportTarget {
  type: 'artist' | 'album' | 'track';
  /** Catalogue id (Discover pages), when there is one. */
  id?: string;
  name: string;
  artist?: string;
  album?: string;
  /** The picture on screen, for "wrong art". */
  cover?: string;
}

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '');

export class ReportError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

/** The heal needs a report stands for. */
export function needsForReport(t: ReportTarget, reason: ReportReason): unknown[] {
  const artist = t.type === 'artist' ? t.name : t.artist || '';
  const needs: unknown[] = [];
  if (reason === 'missing-tracks') {
    if (t.type === 'artist') needs.push({ kind: 'releases', artist: t.id, name: t.name });
    if (t.type === 'album') needs.push({ kind: 'tracklist', album: t.id, artist, title: t.name });
    if (t.type === 'track' && t.album) needs.push({ kind: 'tracklist', artist, title: t.album });
  }
  if (reason === 'wrong-art') {
    if (t.type === 'artist') needs.push({ kind: 'art', target: 'artist', artist: t.name, broken: t.cover || '' });
    else {
      const album = t.type === 'album' ? t.name : t.album || '';
      if (album) needs.push({ kind: 'art', target: 'album', artist, album, broken: t.cover || '' });
    }
  }
  if (reason === 'wrong-info') {
    if (t.type === 'artist') needs.push({ kind: 'links', entity: 'artist', id: t.id, name: t.name });
    if (t.type === 'album') {
      needs.push({ kind: 'links', entity: 'album', id: t.id, artist, name: t.name });
      needs.push({ kind: 'release-type', album: t.id, artist, title: t.name });
    }
    if (t.type === 'track') {
      needs.push({ kind: 'links', entity: 'recording', artist, name: t.name });
      needs.push({ kind: 'details', artist, title: t.name, album: t.album || '' });
    }
  }
  if (reason === 'duplicate' && t.type !== 'track') needs.push({ kind: 'duplicate', entity: t.type, id: t.id, artist, name: t.name });
  return needs;
}

const label = (t: ReportTarget) => (t.type === 'artist' ? t.name : t.artist ? `${t.name} by ${t.artist}` : t.name);

export function createReport(userId: string, body: unknown, db: Database = defaultDb): { id: string; status: string; queued: number } {
  const o = body && typeof body === 'object' ? (body as Record<string, any>) : {};
  const t = o.target && typeof o.target === 'object' ? o.target : {};
  const type = t.type === 'artist' || t.type === 'album' || t.type === 'track' ? t.type : null;
  const reason = REPORT_REASONS.find(r => r === o.reason);
  const target: ReportTarget | null = type
    ? { type, id: str(t.id, 80) || undefined, name: str(t.name, 300), artist: str(t.artist, 200) || undefined, album: str(t.album, 300) || undefined, cover: str(t.cover, 1000) || undefined }
    : null;
  if (!target || !target.name) throw new ReportError('Say what the problem is on');
  if (!reason) throw new ReportError('Pick what is wrong');
  const details = str(o.details, 1000);
  const recent = Number((db.query("SELECT COUNT(*) AS n FROM heal_reports WHERE user_id = ? AND created_at > datetime('now', '-1 hour')").get(userId) as any).n);
  if (recent >= 20) throw new ReportError('That is a lot of reports in an hour. Try again later.', 429);

  const needs = needsForReport(target, reason);
  const answers = requestHeal(needs, 'report', db);
  const keys = needs.map(n => needKey(n, db)).filter((k, i) => k && answers[i]?.status !== 'none');
  const pending = answers.some(a => a.status === 'pending' || a.status === 'held');
  const fixedNow = answers.length > 0 && answers.every(a => a.status === 'fixed');
  const checked = answers.some(a => a.checked);
  // noted: no automatic fix exists for this (e.g. "something else"); it waits for a person in the curator panel
  const status = pending ? 'queued' : fixedNow ? 'fixed' : checked ? 'none' : keys.length === 0 ? 'noted' : 'none';
  const said = status === 'none' && checked ? 'Looked into it: nothing looks missing or wrong in the catalogue. The report is kept for a person to look at.' : '';
  const id = `hr_${randomUUID()}`;
  db.prepare(
    `INSERT INTO heal_reports (id, user_id, target_type, target, reason, details, job_keys, status, created_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), CASE WHEN ? = 'queued' THEN NULL ELSE datetime('now') END)`
  ).run(id, userId, target.type, JSON.stringify(target), reason, details, JSON.stringify(keys), status, status);
  const kind = status === 'queued' ? 'heal_queued' : status === 'fixed' ? 'heal_fixed' : status === 'none' ? 'heal_none' : 'heal_noted';
  createNotification({ userId, kind, subjectType: 'heal_report', subjectId: id, data: { label: label(target), reason, ...(said ? { said } : {}) }, collapse: false }, db);
  return { id, status, queued: keys.length };
}

/** Where a set of finished jobs leaves a report: fixed when one changed something, review while one waits on a person. */
export function reportOutcome(keys: string[], db: Database): { status: 'queued' | 'fixed' | 'review' | 'none'; said: string } {
  const rows = keys.map(k => db.query('SELECT status, result FROM heal_jobs WHERE key = ?').get(k) as { status: string; result: string | null } | null);
  const states = rows.map(r => r?.status || 'none');
  if (states.some(s => s === 'queued' || s === 'held')) return { status: 'queued', said: '' };
  const said = rows
    .map(r => {
      try {
        return r?.result ? String((JSON.parse(r.result) as { said?: string }).said || '') : '';
      } catch {
        return '';
      }
    })
    .filter(Boolean);
  const status = states.some(s => s === 'fixed') ? 'fixed' : states.some(s => s === 'review') ? 'review' : 'none';
  return { status, said: [...new Set(said)].join(' ') };
}

const NOTIFY = { fixed: 'heal_fixed', review: 'heal_review', none: 'heal_none' } as const;

/** Tells the reporter how a report ended, and stores it. */
export function settleReport(r: { id: string; user_id: string; target: string; reason: string }, status: 'fixed' | 'review' | 'none', said: string, db: Database): void {
  db.prepare("UPDATE heal_reports SET status = ?, resolved_at = CASE WHEN ? = 'review' THEN NULL ELSE datetime('now') END WHERE id = ?").run(status, status, r.id);
  const target = JSON.parse(r.target) as ReportTarget;
  createNotification(
    { userId: r.user_id, kind: NOTIFY[status], subjectType: 'heal_report', subjectId: r.id, data: { label: label(target), reason: r.reason, ...(said ? { said } : {}) }, collapse: false },
    db
  );
}

/** When a report's last job ends, the reporter hears how it went. */
function settleReports(jobKey: string, _status: string, db: Database): void {
  const open = db
    .query("SELECT id, user_id, target, reason, job_keys FROM heal_reports WHERE status = 'queued' AND job_keys LIKE ? LIMIT 50")
    .all(`%${JSON.stringify(jobKey)}%`) as any[];
  for (const r of open) {
    const out = reportOutcome(JSON.parse(r.job_keys) as string[], db);
    if (out.status === 'queued') continue;
    settleReport(r, out.status, out.said, db);
  }
}

/**
 * A person decided an item on the review list: reports waiting on these jobs get the answer.
 * Their jobs are closed too, so the page asking again does not undo the decision.
 */
export function settleReviewed(jobKeys: string[], outcome: 'fixed' | 'none', said: string, db: Database = defaultDb): number {
  let n = 0;
  for (const k of jobKeys) {
    db.prepare("UPDATE heal_jobs SET status = ?, note = ?, result = ?, checked_at = datetime('now') WHERE key = ? AND status IN ('review', 'none', 'fixed')").run(
      outcome,
      said.slice(0, 300),
      JSON.stringify({ said }),
      k
    );
    const waiting = db
      .query("SELECT id, user_id, target, reason, job_keys FROM heal_reports WHERE status IN ('review', 'queued') AND job_keys LIKE ? LIMIT 50")
      .all(`%${JSON.stringify(k)}%`) as any[];
    for (const r of waiting) {
      settleReport(r, outcome, said, db);
      n++;
    }
  }
  return n;
}

onJobDone(settleReports);

export function listReports(userId: string, db: Database = defaultDb) {
  return (db.query('SELECT id, target, reason, status, created_at, resolved_at FROM heal_reports WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(userId) as any[]).map(r => ({
    id: r.id,
    target: JSON.parse(r.target),
    reason: r.reason,
    status: r.status,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
  }));
}
