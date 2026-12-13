import React, { useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../components/AppDialog';

/**
 * Smart healing on the Control page: is it running, what it is working on, what it changed (with undo),
 * and the reports people sent. Switches and undo are for administrators (server/heal/admin.ts).
 */

interface Overview {
  config: { enabled: boolean; dryRun: boolean; catalogWrites: boolean };
  locked: { enabled: boolean; dryRun: boolean; catalogWrites: boolean };
  catalogAttached: boolean;
  limits: Record<string, { used: number; perHour: number }>;
  kinds: string[];
  jobs: Record<string, Record<string, number>>;
  log: Array<LogRow>;
  reports: Array<{ id: string; target_type: string; target: { name?: string; artist?: string }; reason: string; details: string; status: string; created_at: string; username: string | null }>;
  queue: Array<{ key: string; kind: string; status: string; priority: number; trigger: string; tries: number; note: string | null; next_try_at: string }>;
  recent: Array<{ key: string; kind: string; status: string; trigger: string; note: string | null; checked_at: string }>;
  flags: Array<{ key: string; kind: string; target: string; detail: string; created_at: string }>;
  review: ReviewItem[];
  fixesLastHour: number;
}
interface ReviewArtist {
  id: number;
  name?: string;
  disambiguation?: string;
  origin?: string;
  deezerId?: number | null;
  fans?: number;
  picture?: string;
  musicbrainz?: boolean;
  releases?: number;
  titles?: string[];
}
interface ReviewItem {
  key: string;
  entity: 'artist' | 'album';
  createdAt: string;
  items: ReviewArtist[];
  keep: number | null;
  evidence: { sharedTitles: number; sharedIsrcs: number; sameDeezer: boolean; deezerConflict: boolean; bothMbid: boolean; disambiguationConflict: boolean } | null;
  canMerge: boolean;
}
interface LogRow {
  id: number;
  job_key: string;
  kind: string;
  target_db: string;
  target_table: string;
  target_id: string;
  field: string | null;
  op: string;
  from_value: string | null;
  to_value: string | null;
  source: string;
  confidence: number;
  trigger: string;
  dry_run: number;
  created_at: string;
  reverted_at: string | null;
}

async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || `The server answered ${res.status}`);
  return data as T;
}

const when = (raw: string | null | undefined) => {
  if (!raw) return '';
  const d = new Date(/[zZ]$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

const KIND_LABELS: Record<string, string> = {
  art: 'Artwork',
  tracklist: 'Track lists',
  releases: 'Missing releases',
  'new-releases': 'New & charting releases',
  links: 'Deezer ids, ISRCs',
  namesakes: 'Same-name artists',
  'release-type': 'Release types',
  details: 'Track length, year, ISRC',
  duplicate: 'Duplicates',
};
const STATUS_COLUMNS = ['queued', 'held', 'fixed', 'review', 'none', 'dry', 'reverted'] as const;
const STATUS_LABELS: Record<string, string> = { queued: 'Queued', held: 'Held', fixed: 'Fixed', review: 'For review', none: 'Not found', dry: 'Dry run', reverted: 'Undone' };
const REASONS: Record<string, string> = {
  'missing-tracks': 'Missing tracks or releases',
  'wrong-art': 'Wrong picture',
  'wrong-info': 'Wrong details',
  duplicate: 'Listed twice',
  other: 'Something else',
};

const short = (v: string | null) => {
  if (v === null || v === undefined || v === '') return '(blank)';
  let text = v;
  try {
    const parsed = JSON.parse(v);
    text = typeof parsed === 'string' ? parsed : typeof parsed === 'object' && parsed && '$hex' in parsed ? 'Deezer image' : JSON.stringify(parsed);
  } catch {}
  return text.length > 60 ? `${text.slice(0, 57)}…` : text;
};

const parsed = (v: string | null): any => {
  try {
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
};

const what = (r: LogRow) => {
  const to = parsed(r.to_value);
  const by = (x: any) => (x?.artistName ? ` by ${x.artistName}` : '');
  if (r.op === 'insert-album') return `Added release “${to?.title ?? '?'}”${by(to)}`;
  if (r.op === 'add-track') return `Added track ${to?.track_no ? `${to.track_no}. ` : ''}“${to?.title ?? '?'}”${by(to)} to release ${r.field?.replace(/^album:/, '') || ''}`;
  if (r.op === 'art') return `Artwork for ${r.target_id.replace(/^(artist|album):/, '').replace('|', ' – ')}`;
  if (r.op === 'value') return `Track details for ${r.target_id.replace(/^details:/, '').replace('|', ' – ')}`;
  if (r.op === 'flag') return `Sent ${r.target_id.replace(/^duplicate:/, '')} for review`;
  if (r.op === 'merge-artist') return `Merged artist ${to?.from ?? r.target_id} into ${to?.to ?? '?'} (${to?.albums?.length ?? 0} releases, ${to?.credits?.length ?? 0} credits moved)`;
  return `${r.target_table} ${r.target_id}: ${r.field} ${short(r.from_value)} → ${short(r.to_value)}`;
};

const Dot: React.FC<{ state: 'ok' | 'off' | 'bad' }> = ({ state }) => <span className={`ctl-dot ctl-dot-${state}`} aria-hidden="true" />;

const evidenceText = (e: ReviewItem['evidence']) => {
  if (!e) return '';
  const bits = [
    `${e.sharedTitles} shared release title${e.sharedTitles === 1 ? '' : 's'}`,
    `${e.sharedIsrcs} shared ISRC${e.sharedIsrcs === 1 ? '' : 's'}`,
    e.sameDeezer ? 'same Deezer id' : e.deezerConflict ? 'different Deezer ids' : '',
    e.bothMbid ? 'two MusicBrainz entries' : '',
    e.disambiguationConflict ? 'different MusicBrainz notes' : '',
  ];
  return bits.filter(Boolean).join(' · ');
};

const ReviewRow: React.FC<{ item: ReviewItem; isAdmin: boolean; busy: string; onMerge: (keep: number) => void; onDismiss: () => void }> = ({ item, isAdmin, busy, onMerge, onDismiss }) => {
  const [keep, setKeep] = useState<number | null>(item.keep ?? item.items[0]?.id ?? null);
  const working = busy === `review:${item.key}`;
  return (
    <li className="ctl-review-item">
      <div className="ctl-review-pair">
        {item.items.map(x => (
          <label key={x.id} className={`ctl-review-card${keep === x.id ? ' is-keep' : ''}`}>
            {item.canMerge && isAdmin && <input type="radio" name={item.key} checked={keep === x.id} onChange={() => setKeep(x.id)} aria-label={`Keep ${x.name || x.id}`} />}
            {x.picture ? <img src={x.picture} alt="" width={36} height={36} loading="lazy" /> : <span className="ctl-review-ph" aria-hidden="true" />}
            <span className="ctl-review-text">
              <strong>
                {keep === x.id && item.canMerge ? '★ ' : ''}
                {x.name || (item.entity === 'album' ? `Release #${x.id}` : `#${x.id}`)}
              </strong>
              <span className="ctl-dim">
                #{x.id}
                {x.disambiguation ? ` · ${x.disambiguation}` : ''}
                {x.origin ? ` · ${x.origin}` : ''}
                {x.releases !== undefined ? ` · ${x.releases} releases` : ''}
                {x.deezerId ? ` · Deezer ${x.deezerId}` : ''}
                {x.musicbrainz ? ' · MusicBrainz' : ''}
              </span>
              {x.titles && x.titles.length > 0 && <span className="ctl-dim ctl-review-titles">{x.titles.join(', ')}</span>}
            </span>
          </label>
        ))}
      </div>
      <div className="ctl-review-foot">
        <span className="ctl-dim">{evidenceText(item.evidence) || when(item.createdAt)}</span>
        {isAdmin && (
          <span className="ctl-review-actions">
            {item.canMerge && (
              <button type="button" className="ctl-btn ctl-btn-primary" disabled={Boolean(busy) || keep === null} onClick={() => keep !== null && onMerge(keep)}>
                {working ? 'Working…' : 'Merge'}
              </button>
            )}
            <button type="button" className="ctl-btn" disabled={Boolean(busy)} onClick={onDismiss}>
              Not the same
            </button>
          </span>
        )}
      </div>
    </li>
  );
};

export const HealingSection: React.FC<{ isAdmin: boolean }> = ({ isAdmin }) => {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await call<Overview>('/api/control/heal'));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smart healing status is unavailable');
    }
  }, []);

  useEffect(() => {
    void load();
    // Faster while there is work in the queue
    const busyQueue = Boolean(data && Object.values(data.jobs).some(s => (s.queued || 0) > 0));
    const timer = window.setInterval(() => void load(), busyQueue ? 5000 : 20000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, Boolean(data && Object.values(data.jobs).some(s => (s.queued || 0) > 0))]);

  const act = async (key: string, run: () => Promise<{ overview?: Overview } & Record<string, unknown>>, done: (r: any) => string) => {
    setBusy(key);
    setNotice(null);
    try {
      const r = await run();
      if (r.overview) setData(r.overview);
      setNotice({ kind: 'ok', text: done(r) });
    } catch (err) {
      setNotice({ kind: 'bad', text: err instanceof Error ? err.message : 'That did not work' });
    } finally {
      setBusy('');
    }
  };

  const flip = async (name: 'enabled' | 'dryRun' | 'catalogWrites', on: boolean) => {
    const copy = {
      enabled: on
        ? { title: 'Turn smart healing on?', message: 'Jobs start again: gaps that pages show are looked up and fixed for everyone.', label: 'Turn on' }
        : { title: 'Turn smart healing off?', message: 'No new jobs are queued and the queue stops. Pages keep showing what is already known.', label: 'Turn off' },
      dryRun: on
        ? { title: 'Start a dry run?', message: 'Jobs still look things up, and log what they would change, but change nothing.', label: 'Start dry run' }
        : { title: 'End the dry run?', message: 'Jobs write their fixes again. Jobs that ran dry can be run again from here.', label: 'End dry run' },
      catalogWrites: on
        ? { title: 'Allow catalogue fixes?', message: 'Fixes to the shared catalogue (track lists, releases, links, types) are written for everyone. Held jobs run now. Every change is logged and can be undone.', label: 'Allow' }
        : { title: 'Stop catalogue fixes?', message: 'Jobs that would change the catalogue wait (held). Artwork and track details still fill in.', label: 'Stop' },
    }[name];
    if (!(await confirmDialog({ title: copy.title, message: copy.message, confirmLabel: copy.label, danger: name === 'enabled' && !on }))) return;
    void act(`switch:${name}`, () => call('/api/control/heal/switch', { name, on }), r =>
      r.requeued ? `Done. ${r.requeued} held jobs are queued again.` : 'Done.'
    );
  };

  const undo = async (r: LogRow) => {
    const ok = await confirmDialog({ title: 'Undo this fix?', message: `${what(r)}. It is put back as it was, unless it changed again since.`, confirmLabel: 'Undo', danger: true });
    if (!ok) return;
    void act(`undo:${r.id}`, () => call('/api/control/heal/revert', { id: r.id }), x => String(x.said || 'Undone.'));
  };

  const decide = async (item: ReviewItem, action: 'merge' | 'dismiss', keep?: number) => {
    const names = item.items.map(x => x.name || `#${x.id}`);
    const ok = await confirmDialog(
      action === 'merge'
        ? {
            title: 'Merge these profiles?',
            message: `Everything moves to ${item.items.find(x => x.id === keep)?.name || 'the starred profile'} (#${keep}); the other becomes a redirect. Reporters are told it is fixed. Undo from the log.`,
            confirmLabel: 'Merge',
          }
        : { title: 'Not the same?', message: `${names.join(' and ')} stay separate and are not suggested again. Reporters are told these are different.`, confirmLabel: 'Not the same' }
    );
    if (!ok) return;
    void act(`review:${item.key}`, () => call('/api/control/heal/review', { key: item.key, action, keep }), r => String(r.said || 'Done.'));
  };

  const retry = (status: 'held' | 'dry' | 'none') =>
    void act(`retry:${status}`, () => call('/api/control/heal/retry', { status }), r => `${r.requeued} jobs queued again.`);

  const totals = (status: string) => (data ? Object.values(data.jobs).reduce((n, s) => n + (s[status] || 0), 0) : 0);
  const c = data?.config;
  const switches: Array<{ name: 'enabled' | 'dryRun' | 'catalogWrites'; label: string; on: boolean; good: boolean; text: string }> = c
    ? [
        { name: 'enabled', label: 'Smart healing', on: c.enabled, good: c.enabled, text: c.enabled ? 'On. Gaps shown on pages and reports get fixed.' : 'Off. Nothing is queued or looked up.' },
        { name: 'catalogWrites', label: 'Catalogue fixes', on: c.catalogWrites, good: c.catalogWrites, text: c.catalogWrites ? 'Allowed. Fixes are written to the shared catalogue.' : 'Held. Catalogue jobs wait until this is allowed.' },
        { name: 'dryRun', label: 'Dry run', on: c.dryRun, good: !c.dryRun, text: c.dryRun ? 'On. Jobs log what they would change, and change nothing.' : 'Off.' },
      ]
    : [];
  const log = data ? (showAll ? data.log : data.log.slice(0, 12)) : [];

  return (
    <section className="ctl-section ctl-heal">
      <div className="ctl-section-head">
        <div>
          <h2>Smart healing</h2>
          <p className="ctl-note">
            Fills what the catalogue is missing (artwork, track lists, releases, links, types, track details) when a page shows the gap or
            someone reports it. Pages never look things up online; these jobs do, one at a time, and every change can be undone.
          </p>
        </div>
        <div className="ctl-actions">
          <button type="button" className="ctl-btn" onClick={() => void load()}>
            Refresh
          </button>
        </div>
      </div>

      {error && <p className="ctl-bad">{error}</p>}
      {notice && <p className={`ctl-notice ctl-notice-${notice.kind}`}>{notice.text}</p>}

      {data && (
        <>
          <dl className="ctl-list">
            {switches.map(s => (
              <div key={s.name}>
                <dt>
                  <Dot state={s.good ? 'ok' : s.name === 'enabled' ? 'bad' : 'off'} />
                  {s.label}
                </dt>
                <dd>
                  {s.text}{' '}
                  {data.locked[s.name] ? (
                    <span className="ctl-dim">Set in the server’s .env file.</span>
                  ) : (
                    isAdmin && (
                      <button type="button" className="ctl-link" disabled={busy === `switch:${s.name}`} onClick={() => void flip(s.name, !s.on)}>
                        {s.name === 'enabled' ? (s.on ? 'Turn off' : 'Turn on') : s.name === 'dryRun' ? (s.on ? 'End dry run' : 'Start dry run') : s.on ? 'Stop' : 'Allow'}
                      </button>
                    )
                  )}
                </dd>
              </div>
            ))}
            <div>
              <dt>
                <Dot state={data.catalogAttached ? 'ok' : 'bad'} />
                This hour
              </dt>
              <dd>
                {data.fixesLastHour} changes made. Jobs {data.limits.jobs?.used ?? 0} of {data.limits.jobs?.perHour ?? 0}, Deezer lookups{' '}
                {data.limits.deezer?.used ?? 0} of {data.limits.deezer?.perHour ?? 0} an hour (at most one a second).
                {!data.catalogAttached && <span className="ctl-bad"> The catalogue is not attached.</span>}
              </dd>
            </div>
          </dl>

          <h3>Jobs</h3>
          <div className="ctl-table-wrap">
            <table className="ctl-table">
              <thead>
                <tr>
                  <th>Kind</th>
                  {STATUS_COLUMNS.map(s => (
                    <th key={s} className="ctl-num">
                      {STATUS_LABELS[s]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.kinds.map(k => (
                  <tr key={k}>
                    <td>{KIND_LABELS[k] || k}</td>
                    {STATUS_COLUMNS.map(s => (
                      <td key={s} className="ctl-num">
                        {(data.jobs[k]?.[s] || 0).toLocaleString()}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {isAdmin && (totals('held') > 0 || totals('dry') > 0 || totals('none') > 0) && (
            <div className="ctl-row-actions">
              {totals('held') > 0 && (
                <button type="button" className="ctl-btn" disabled={busy === 'retry:held'} onClick={() => retry('held')}>
                  Run held jobs ({totals('held')})
                </button>
              )}
              {totals('dry') > 0 && (
                <button type="button" className="ctl-btn" disabled={busy === 'retry:dry'} onClick={() => retry('dry')}>
                  Run dry-run jobs for real ({totals('dry')})
                </button>
              )}
              {totals('none') > 0 && (
                <button type="button" className="ctl-btn" disabled={busy === 'retry:none'} onClick={() => retry('none')}>
                  Try not-found again ({totals('none')})
                </button>
              )}
            </div>
          )}

          {data.queue.length > 0 && (
            <>
              <h3>Up next</h3>
              <ul className="ctl-plain">
                {data.queue.slice(0, 8).map(j => (
                  <li key={j.key}>
                    <span>
                      {KIND_LABELS[j.kind] || j.kind}: {j.key.slice(j.kind.length + 1)}
                    </span>
                    <span className="ctl-dim">
                      {j.status === 'held' ? 'held for catalogue fixes' : j.trigger === 'report' ? 'reported' : j.trigger === 'render' ? 'seen on a page' : 'scan'}
                      {j.tries ? `, try ${j.tries + 1}` : ''}
                      {j.note ? `, ${j.note}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          <h3>Changes made</h3>
          {data.log.length === 0 ? (
            <p className="ctl-dim">Nothing changed yet.</p>
          ) : (
            <div className="ctl-table-wrap">
              <table className="ctl-table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Change</th>
                    <th>From</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {log.map(r => (
                    <tr key={r.id} className={r.reverted_at || r.dry_run ? 'ctl-row-off' : undefined}>
                      <td>
                        <span className="ctl-dim">#{r.id}</span> <span className="ctl-heal-when">{when(r.created_at)}</span>
                      </td>
                      <td>
                        {what(r)}
                        {r.dry_run ? <span className="ctl-tag">Dry run</span> : null}
                        {r.reverted_at ? <span className="ctl-tag ctl-tag-bad">Undone</span> : null}
                      </td>
                      <td className="ctl-dim">
                        {r.source}, {Math.round(r.confidence * 100)}% sure, {r.trigger === 'report' ? 'reported' : r.trigger === 'render' ? 'seen on a page' : 'scan'}
                      </td>
                      <td>
                        {isAdmin && !r.reverted_at && !r.dry_run && r.op !== 'flag' && (
                          <button type="button" className="ctl-link ctl-link-bad" disabled={busy === `undo:${r.id}`} onClick={() => void undo(r)}>
                            Undo
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.log.length > 12 && (
            <button type="button" className="ctl-link" onClick={() => setShowAll(v => !v)}>
              {showAll ? 'Show fewer' : `Show the last ${data.log.length}`}
            </button>
          )}

          <h3>Reports</h3>
          {data.reports.length === 0 ? (
            <p className="ctl-dim">No problems reported yet.</p>
          ) : (
            <ul className="ctl-plain">
              {data.reports.slice(0, 12).map(r => (
                <li key={r.id}>
                  <span>
                    {REASONS[r.reason] || r.reason}: {r.target.name}
                    {r.target.artist ? ` by ${r.target.artist}` : ''} <span className="ctl-tag">{STATUS_LABELS[r.status] || r.status}</span>
                  </span>
                  <span className="ctl-dim">
                    {r.username ? `@${r.username}, ` : ''}
                    {when(r.created_at)}
                    {r.details ? `: “${r.details}”` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {(data.review || []).length > 0 && (
            <>
              <h3>Review: possible duplicates</h3>
              <p className="ctl-dim">
                Not merged automatically: the evidence was not clear enough. Merge keeps the starred profile and turns the other into a redirect (undo from the log).
              </p>
              <ul className="ctl-review">
                {data.review.map(item => (
                  <ReviewRow key={item.key} item={item} isAdmin={isAdmin} busy={busy} onMerge={keep => void decide(item, 'merge', keep)} onDismiss={() => void decide(item, 'dismiss')} />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
};
