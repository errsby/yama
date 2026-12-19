import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { LibraryNode, RateScale, Track } from '../types';
import { getSystemItems, isSystemNode } from '../types';
import { formatRatingShort, isRated } from '../ratingUtils';
import { trackArtNeed } from '../services/artHeal';
import { CoverArt } from './CoverArt';
import './ProfileOverview.css';

/**
 * Profile tabs beyond the crate table: History (what was archived, when) and Splats (recently played).
 * Everything is derived from the library tree the app already holds, so it works signed in and signed out.
 * Removals, renames and earlier ratings are not recorded anywhere yet, so History shows additions and
 * current ratings only.
 */

export type ProfileTab = 'overview' | 'library' | 'splats' | 'history' | 'friends';

const SPLAT_PAGE = 60;
const HISTORY_PAGE = 40;
const DAY = 86_400_000;

/** SQLite "YYYY-MM-DD HH:MM:SS" (UTC) or ISO → ms. */
function parseStamp(raw?: string | null): number | null {
  if (!raw) return null;
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

const key = (...parts: string[]) => parts.map(p => p.trim().toLowerCase()).join('\u0000');

function dayLabel(ms: number): string {
  const d = new Date(ms);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(today) - start(d)) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

const timeLabel = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

function agoLabel(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 2 * 86400) return 'yesterday';
  return dayLabel(ms);
}

// ---------------------------------------------------------------- History

type HistoryKind = 'crate' | 'album' | 'artist' | 'track' | 'rating';

interface HistoryEvent {
  id: string;
  at: number;
  kind: HistoryKind;
  verb: string;
  name: string;
  rest?: string;
  detail?: string;
  cover?: string;
  coverType: string;
  seed: string;
}

const KIND_LABEL: Record<HistoryKind, string> = {
  crate: 'Crate',
  album: 'Album',
  artist: 'Artist',
  track: 'Tracks',
  rating: 'Rating',
};

function buildHistory(library: LibraryNode[], scale: RateScale): HistoryEvent[] {
  const events: HistoryEvent[] = [];
  const walk = (nodes: LibraryNode[], parent: LibraryNode | null) => {
    for (const n of nodes) {
      if (isSystemNode(n.id)) continue;
      const created = parseStamp(n.created_at);
      const kind: HistoryKind = n.type === 'Album' ? 'album' : n.type === 'Artist' ? 'artist' : 'crate';
      if (created) {
        events.push({
          id: `n:${n.id}`,
          at: created,
          kind,
          verb: kind === 'album' ? 'Archived' : kind === 'artist' ? 'Added the artist' : 'Created the crate',
          name: n.name,
          rest: kind === 'album' && n.tracks[0]?.a ? `by ${n.tracks[0].a}` : undefined,
          detail: [n.type !== 'Album' && n.type !== 'Artist' ? n.type : '', parent ? `in ${parent.name}` : '', n.tracks.length ? `${n.tracks.length} track${n.tracks.length === 1 ? '' : 's'}` : '']
            .filter(Boolean)
            .join(' · '),
          cover: n.cover_url,
          coverType: kind === 'artist' ? 'artist' : kind === 'album' ? 'album' : 'folder',
          seed: n.name,
        });
      }
      const ratedAt = parseStamp(n.rated_at);
      if (ratedAt && isRated(n.rating)) {
        events.push({
          id: `nr:${n.id}`,
          at: ratedAt,
          kind: 'rating',
          verb: 'Rated',
          name: n.name,
          rest: formatRatingShort(n.rating, scale),
          detail: n.type,
          cover: n.cover_url,
          coverType: n.type === 'Artist' ? 'artist' : 'album',
          seed: n.name,
        });
      }

      // Tracks added to this crate within the same minute become one line
      const batches = new Map<number, Track[]>();
      for (const t of n.tracks) {
        const at = parseStamp(t.created_at);
        if (at) {
          const minute = Math.floor(at / 60_000);
          (batches.get(minute) ?? batches.set(minute, []).get(minute)!).push(t);
        }
        const tRated = parseStamp(t.rated_at);
        if (tRated && isRated(t.rating)) {
          events.push({
            id: `tr:${t.id}`,
            at: tRated,
            kind: 'rating',
            verb: t.is_pick ? 'Rated and marked as a Standout' : 'Rated',
            name: t.t,
            rest: formatRatingShort(t.rating, scale),
            detail: [t.a, t.al].filter(Boolean).join(' · '),
            cover: t.cover_url,
            coverType: 'track',
            seed: `${t.a} ${t.al}`,
          });
        }
      }
      for (const [minute, list] of batches) {
        const first = list[0];
        if (!first) continue;
        // An album's own tracks arriving with it are already its "Archived" line
        if (kind === 'album' && created && Math.abs(minute * 60_000 - created) < 120_000) continue;
        const artists = [...new Set(list.map(t => t.a).filter(Boolean))];
        events.push({
          id: `tb:${n.id}:${minute}`,
          at: minute * 60_000,
          kind: 'track',
          verb: list.length === 1 ? 'Added' : `Added ${list.length} tracks to`,
          name: list.length === 1 ? first.t : n.name,
          rest: list.length === 1 ? `to ${n.name}` : undefined,
          detail:
            list.length === 1
              ? [first.a, first.al].filter(Boolean).join(' · ')
              : artists.length > 3
                ? `${artists.slice(0, 3).join(', ')} and ${artists.length - 3} more`
                : artists.join(', '),
          cover: first.cover_url || n.cover_url,
          coverType: 'album',
          seed: `${first.a} ${first.al}`,
        });
      }
      walk(n.children, n);
    }
  };
  walk(library, null);
  return events.sort((a, b) => b.at - a.at);
}

const FILTERS: Array<{ id: 'all' | HistoryKind; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'crate', label: 'Crates' },
  { id: 'album', label: 'Albums' },
  { id: 'artist', label: 'Artists' },
  { id: 'track', label: 'Tracks' },
  { id: 'rating', label: 'Ratings' },
];

const fmt = (n: number) => n.toLocaleString();
const startOfToday = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** The page frame every profile tab shares: a wide main column and a side rail, in the owner's accent. */
const Frame: React.FC<{ accent?: string; main: React.ReactNode; rail?: React.ReactNode; className?: string }> = ({ accent, main, rail, className = '' }) => (
  <div className={`pf page-enter ${className}${rail ? '' : ' is-solo'}`} style={accent ? { ['--po-accent' as string]: accent } : undefined}>
    {rail && <aside className="pf-rail">{rail}</aside>}
    <div className="pf-main">{main}</div>
  </div>
);

/** An open section with a small grey heading, as on the Overview tab. */
const Sec: React.FC<{ title?: string; end?: React.ReactNode; children: React.ReactNode; delay?: number; className?: string }> = ({ title, end, children, delay = 0, className = '' }) => (
  <section className={`pf-sec ${className}`} style={{ animationDelay: `${Math.min(delay, 8) * 35}ms` }} aria-label={title || undefined}>
    {(title || end) && (
      <header className="pf-h">
        <h3>{title}</h3>
        {end}
      </header>
    )}
    {children}
  </section>
);

const Stats: React.FC<{ items: Array<{ label: string; value: string; hint?: string }> }> = ({ items }) => (
  <div className="pf-stats">
    {items.map(t => (
      <div key={t.label} className="pf-stat" title={t.hint}>
        <span className="pf-stat-value">{t.value}</span>
        <span className="pf-stat-label">{t.label}</span>
      </div>
    ))}
  </div>
);

const ActivityGrid: React.FC<{ events: HistoryEvent[] }> = ({ events }) => {
  const weeks = 12;
  const { cells, total, best } = useMemo(() => {
    const end = startOfToday() + DAY;
    const start = end - weeks * 7 * DAY;
    const counts = new Array<number>(weeks * 7).fill(0);
    for (const e of events) {
      if (e.at < start || e.at >= end || e.kind === 'rating') continue;
      const idx = Math.floor((e.at - start) / DAY);
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
    const max = Math.max(1, ...counts);
    let bestIdx = -1;
    counts.forEach((c, i) => {
      if (c > 0 && (bestIdx < 0 || c >= (counts[bestIdx] ?? 0))) bestIdx = i;
    });
    return {
      total: counts.reduce((x, y) => x + y, 0),
      best: bestIdx >= 0 ? { day: dayLabel(start + bestIdx * DAY), n: counts[bestIdx] ?? 0 } : null,
      cells: counts.map((c, i) => ({
        level: c === 0 ? 0 : Math.min(4, Math.ceil((c / max) * 4)),
        title: `${new Date(start + i * DAY).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}: ${c} addition${c === 1 ? '' : 's'}`,
      })),
    };
  }, [events]);
  return (
    <div className="pa-grid-wrap">
      <div className="pa-grid" role="img" aria-label={`Archive activity over the last ${weeks} weeks: ${total} additions`}>
        {cells.map((c, i) => (
          <span key={i} className={`pa-cell is-l${c.level}`} title={c.title} />
        ))}
      </div>
      <p className="po-small">
        {fmt(total)} addition{total === 1 ? '' : 's'} in the last {weeks} weeks
        {best ? ` · busiest ${best.day} (${best.n})` : ''}
      </p>
    </div>
  );
};

/** Pills that switch what a list shows, with a count on each (History's kinds, Friends' lists). */
const Seg = <T extends string>({ items, value, onChange, label }: { items: Array<{ id: T; label: string; count?: number }>; value: T; onChange: (id: T) => void; label: string }) => (
  <span className="pf-seg" role="group" aria-label={label}>
    {items.map(i => (
      <button key={i.id} type="button" className={value === i.id ? 'is-on' : ''} aria-pressed={value === i.id} onClick={() => onChange(i.id)}>
        {i.label}
        {typeof i.count === 'number' && <span className="pf-seg-count">{fmt(i.count)}</span>}
      </button>
    ))}
  </span>
);

const HistoryTab: React.FC<{ library: LibraryNode[]; scale: RateScale; accent?: string }> = ({ library, scale, accent }) => {
  const [filter, setFilter] = useState<'all' | HistoryKind>('all');
  const [shown, setShown] = useState(HISTORY_PAGE);
  const all = useMemo(() => buildHistory(library, scale), [library, scale]);
  const byKind = useMemo(() => {
    const out: Record<'all' | HistoryKind, number> = { all: all.length, crate: 0, album: 0, artist: 0, track: 0, rating: 0 };
    for (const e of all) out[e.kind]++;
    return out;
  }, [all]);
  const visible = useMemo(() => all.filter(e => filter === 'all' || e.kind === filter), [all, filter]);
  const groups = useMemo(() => {
    const out: Array<{ day: string; events: HistoryEvent[] }> = [];
    for (const e of visible.slice(0, shown)) {
      const day = dayLabel(e.at);
      const last = out[out.length - 1];
      if (last && last.day === day) last.events.push(e);
      else out.push({ day, events: [e] });
    }
    return out;
  }, [visible, shown]);
  const stats = useMemo(() => {
    const week = startOfToday() - 6 * DAY;
    const days = new Set(all.map(e => Math.floor(e.at / DAY)));
    return [
      { label: 'Entries', value: fmt(all.length) },
      { label: 'Last 7 days', value: fmt(all.filter(e => e.at >= week).length) },
      { label: 'Days active', value: fmt(days.size), hint: 'Days with at least one addition or rating' },
      ...(all[0] ? [{ label: 'Latest', value: agoLabel(all[0].at) }] : []),
    ];
  }, [all]);

  if (all.length === 0) {
    return (
      <Frame
        accent={accent}
        className="pf-activity"
        main={
          <Sec title="Library history">
            <p className="po-empty">No dated history yet. Anything added to the library or rated from now on shows here, by day.</p>
          </Sec>
        }
      />
    );
  }
  let delay = 0;
  return (
    <Frame
      accent={accent}
      className="pf-activity"
      main={
        <>
          <Sec delay={delay++}>
            <Stats items={stats} />
          </Sec>
          <Sec delay={delay++} className="pa-filter-sec">
            <Seg
              label="Filter history"
              items={FILTERS.filter(f => f.id === 'all' || byKind[f.id] > 0).map(f => ({ ...f, count: byKind[f.id] }))}
              value={filter}
              onChange={id => {
                setFilter(id);
                setShown(HISTORY_PAGE);
              }}
            />
          </Sec>
          {groups.length === 0 && <p className="po-empty">Nothing of this kind yet.</p>}
          {groups.map(g => (
            <Sec key={g.day} title={g.day} delay={delay++} end={<span className="po-small mono">{g.events.length}</span>}>
              <ol className="po-list">
                {g.events.map(e => (
                  <li key={e.id} className="po-row pa-row">
                    <CoverArt src={e.cover || null} size={36} type={e.coverType} seed={e.seed} rounded={e.coverType === 'artist' ? 'full' : 6} />
                    <span className="po-row-text">
                      <span className="pa-row-line">
                        {e.verb} <strong>{e.name}</strong>
                        {e.rest ? ` ${e.rest}` : ''}
                      </span>
                      {e.detail && <span className="po-row-sub">{e.detail}</span>}
                    </span>
                    <span className={`pa-kind is-${e.kind}`}>{KIND_LABEL[e.kind]}</span>
                    <time className="po-row-end mono" dateTime={new Date(e.at).toISOString()}>
                      {timeLabel(e.at)}
                    </time>
                  </li>
                ))}
              </ol>
            </Sec>
          ))}
          {visible.length > shown && (
            <button type="button" className="pf-h-action pa-more" onClick={() => setShown(n => n + HISTORY_PAGE)}>
              Show {Math.min(HISTORY_PAGE, visible.length - shown)} more of {fmt(visible.length - shown)}
            </button>
          )}
        </>
      }
      rail={
        <>
          <Sec title="Archive activity">
            <ActivityGrid events={all} />
          </Sec>
          <Sec title="About history">
            <p className="po-small">Additions and current ratings, newest first. Removals, renames and earlier ratings aren’t recorded yet.</p>
          </Sec>
        </>
      }
    />
  );
};

// ---------------------------------------------------------------- Splats

interface Splat {
  track: Track;
  at: number | null;
}

interface SplatStats {
  track: Array<[string, string]>;
  album: Array<[string, string]>;
  artist: Array<[string, string]>;
}

function splatsOf(tree: LibraryNode[]): Splat[] {
  const log = getSystemItems(tree)[0];
  if (!log) return [];
  // The log is kept newest first; play times order it where the server sends them
  return log.tracks
    .map((track, i) => ({ track, at: track.played_at && track.played_at > 0 ? track.played_at * 1000 : null, i }))
    .sort((a, b) => (a.at !== null && b.at !== null ? b.at - a.at : a.i - b.i))
    .map(({ track, at }) => ({ track, at }));
}

function computeStats(splat: Splat, all: Splat[], libraryTracks: Track[], library: LibraryNode[], scale: RateScale): SplatStats {
  const t = splat.track;
  const trackKey = key(t.a, t.t);
  const albumKey = key(t.a, t.al);
  const artistKey = key(t.a);
  const plays = { track: 0, album: 0, artist: 0 };
  let first: number | null = null;
  const perArtist = new Map<string, number>();
  for (const s of all) {
    const a = key(s.track.a);
    perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
    if (key(s.track.a, s.track.t) === trackKey) {
      plays.track++;
      if (s.at && (first === null || s.at < first)) first = s.at;
    }
    if (t.al && key(s.track.a, s.track.al) === albumKey) plays.album++;
    if (a === artistKey) plays.artist++;
  }
  const rank = [...perArtist.entries()].sort((x, y) => y[1] - x[1]).findIndex(([a]) => a === artistKey) + 1;
  const inLibrary = libraryTracks.find(x => key(x.a, x.t) === trackKey);
  const archivedByArtist = libraryTracks.filter(x => key(x.a) === artistKey);
  const archivedAlbum = libraryTracks.filter(x => t.al && key(x.a, x.al) === albumKey);
  const albumNode = (function find(nodes: LibraryNode[]): LibraryNode | null {
    for (const n of nodes) {
      if (n.type === 'Album' && key(n.name) === key(t.al) && n.tracks.some(x => key(x.a) === artistKey)) return n;
      const hit = find(n.children);
      if (hit) return hit;
    }
    return null;
  })(library);
  const share = all.length ? Math.round((plays.artist / all.length) * 1000) / 10 : 0;
  return {
    track: [
      ['Splats', String(plays.track)],
      ['Rating', inLibrary && isRated(inLibrary.rating) ? formatRatingShort(inLibrary.rating, scale) : '—'],
      ['In library', inLibrary ? (inLibrary.is_pick ? 'Yes · Standout' : 'Yes') : 'No'],
      ['First splat', first ? dayLabel(first) : '—'],
    ],
    album: [
      ['Splats', t.al ? String(plays.album) : '—'],
      ['Tracks archived', String(archivedAlbum.length)],
      ['Rating', albumNode && isRated(albumNode.rating) ? formatRatingShort(albumNode.rating, scale) : '—'],
    ],
    artist: [
      ['Splats', String(plays.artist)],
      ['Share of all splats', `${share}%`],
      ['Rank by splats', rank > 0 ? `#${rank} of ${perArtist.size}` : '—'],
      ['Tracks archived', String(archivedByArtist.length)],
    ],
  };
}


const SplatRow: React.FC<{
  splat: Splat;
  stats: SplatStats | null;
  open: boolean;
  onToggle: () => void;
}> = ({ splat, stats, open, onToggle }) => {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onToggle();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onToggle();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onToggle]);
  const t = splat.track;
  const blocks: Array<[string, Array<[string, string]>]> = stats
    ? [
        ['Track', stats.track],
        ['Album', stats.album],
        ['Artist', stats.artist],
      ]
    : [];
  return (
    <li ref={ref} className={`pa-li${open ? ' is-open' : ''}`}>
      <button type="button" className="po-row pa-row is-link" aria-expanded={open} onClick={onToggle} title={`${t.t} · ${t.a}: show stats`}>
        <CoverArt src={t.cover_url || null} size={36} type="album" seed={`${t.a} ${t.al}`} rounded={6} heal={trackArtNeed(t)} />
        <span className="po-row-text">
          <span className="po-row-title">{t.t}</span>
          <span className="po-row-sub">{[t.a, t.al].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="po-row-end mono">{splat.at ? timeLabel(splat.at) : ''}</span>
      </button>
      {open && stats && (
        <div className="pa-pop" role="dialog" aria-label={`Stats for ${t.t}`}>
          <div className="pa-pop-head">
            <div className="pa-pop-title">
              <strong>{t.t}</strong>
              <span>{[t.a, t.al].filter(Boolean).join(' · ')}</span>
            </div>
            <button type="button" className="page-close-btn" onClick={onToggle} aria-label="Close stats">
              <X size={13} />
            </button>
          </div>
          {blocks.map(([label, rows]) => (
            <div key={label} className="pa-pop-block">
              <span className="pa-pop-kind">{label}</span>
              {rows.map(([k, v]) => (
                <div key={k} className="pa-pop-row">
                  <span>{k}</span>
                  <span className="mono">{v}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </li>
  );
};

interface Top {
  name: string;
  sub?: string;
  count: number;
  cover?: string;
  seed: string;
}

function topOf(all: Splat[], keyOf: (t: Track) => string, toTop: (t: Track) => Omit<Top, 'count'>, limit = 5): Top[] {
  const map = new Map<string, Top>();
  for (const { track } of all) {
    const k = keyOf(track);
    if (!k.replace(/\u0000/g, '')) continue;
    const hit = map.get(k);
    if (hit) {
      hit.count++;
      if (!hit.cover && track.cover_url) hit.cover = track.cover_url;
    } else map.set(k, { ...toTop(track), count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
}

const TopList: React.FC<{ items: Top[]; type: string }> = ({ items, type }) => (
  <ul className="po-list">
    {items.map((x, i) => (
      <li key={`${x.name}-${x.sub ?? ''}`} className="po-row">
        <span className="pf-rank">{i + 1}</span>
        <CoverArt src={x.cover || null} size={32} type={type} seed={x.seed} rounded={type === 'artist' ? 'full' : 6} />
        <span className="po-row-text">
          <span className="po-row-title">{x.name}</span>
          {x.sub && <span className="po-row-sub">{x.sub}</span>}
        </span>
        <span className="po-row-end">{fmt(x.count)}</span>
      </li>
    ))}
  </ul>
);

const SplatsTab: React.FC<{
  tree: LibraryNode[];
  library: LibraryNode[];
  libraryTracks: Track[];
  scale: RateScale;
  accent?: string;
}> = ({ tree, library, libraryTracks, scale, accent }) => {
  const all = useMemo(() => splatsOf(tree), [tree]);
  const [open, setOpen] = useState<number | null>(null);
  const [shown, setShown] = useState(SPLAT_PAGE);
  const groups = useMemo(() => {
    const out: Array<{ day: string; items: Array<{ s: Splat; i: number }> }> = [];
    all.slice(0, shown).forEach((s, i) => {
      const day = s.at ? dayLabel(s.at) : 'Earlier';
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push({ s, i });
      else out.push({ day, items: [{ s, i }] });
    });
    return out;
  }, [all, shown]);
  const stats = useMemo(() => {
    const today = startOfToday();
    const week = today - 6 * DAY;
    const dated = all.some(s => s.at);
    return [
      { label: 'Splats', value: fmt(all.length) },
      ...(dated
        ? [
            { label: 'Today', value: fmt(all.filter(s => s.at && s.at >= today).length) },
            { label: 'Last 7 days', value: fmt(all.filter(s => s.at && s.at >= week).length) },
          ]
        : []),
      { label: 'Artists', value: fmt(new Set(all.map(s => key(s.track.a))).size) },
      { label: 'Tracks', value: fmt(new Set(all.map(s => key(s.track.a, s.track.t))).size) },
    ];
  }, [all]);
  const topArtists = useMemo(() => topOf(all, t => key(t.a), t => ({ name: t.a, seed: t.a, cover: undefined })), [all]);
  const topTracks = useMemo(() => topOf(all, t => key(t.a, t.t), t => ({ name: t.t, sub: t.a, seed: `${t.a} ${t.al}`, cover: t.cover_url })), [all]);
  const openStats = useMemo(() => {
    const s = open === null ? null : all[open];
    return s ? computeStats(s, all, libraryTracks, library, scale) : null;
  }, [open, all, libraryTracks, library, scale]);

  if (all.length === 0) {
    return (
      <Frame
        accent={accent}
        className="pf-activity"
        main={
          <Sec title="Splats">
            <p className="po-empty">No splats yet. Plays from Deezer show up here as you listen.</p>
          </Sec>
        }
      />
    );
  }
  let delay = 0;
  return (
    <Frame
      accent={accent}
      className="pf-activity"
      main={
        <>
          <Sec delay={delay++}>
            <Stats items={stats} />
          </Sec>
          {groups.map(g => (
            <Sec key={g.day} title={g.day} delay={delay++} end={<span className="po-small mono">{g.items.length}</span>}>
              <ol className="po-list">
                {g.items.map(({ s, i }) => (
                  <SplatRow key={`${s.track.id}-${i}`} splat={s} open={open === i} stats={open === i ? openStats : null} onToggle={() => setOpen(o => (o === i ? null : i))} />
                ))}
              </ol>
            </Sec>
          ))}
          {all.length > shown && (
            <button type="button" className="pf-h-action pa-more" onClick={() => setShown(n => n + SPLAT_PAGE)}>
              Show {Math.min(SPLAT_PAGE, all.length - shown)} more of {fmt(all.length - shown)}
            </button>
          )}
        </>
      }
      rail={
        <>
          <Sec title="Most splatted artists">
            <TopList items={topArtists} type="artist" />
          </Sec>
          <Sec title="Most splatted tracks">
            <TopList items={topTracks} type="track" />
          </Sec>
          <Sec title="About splats">
            <p className="po-small">Every play in the Recently Played log, newest first. Select one for its track, album and artist stats.</p>
          </Sec>
        </>
      }
    />
  );
};

// ---------------------------------------------------------------- Tabs

interface ProfileActivityProps {
  tab: ProfileTab;
  onTabChange: (tab: ProfileTab) => void;
  tree: LibraryNode[];
  library: LibraryNode[];
  libraryTracks: Track[];
  rateScale: RateScale;
  /** The owner's profile colour */
  accent?: string;
}

/** Tab row for the profile page; the Library tab is the existing crate table, rendered by the caller. */
export const ProfileTabs: React.FC<
  Pick<ProfileActivityProps, 'tab' | 'onTabChange' | 'tree'> & {
    showFriends?: boolean;
    /** The owner's tab, first in the row: their @handle with a small avatar. */
    owner?: { label: string; icon?: React.ReactNode };
  }
> = ({ tab, onTabChange, tree, showFriends = false, owner }) => {
  const splatCount = useMemo(() => getSystemItems(tree)[0]?.tracks.length ?? 0, [tree]);
  const tabs: Array<{ id: ProfileTab; label: string; count?: number; icon?: React.ReactNode }> = [
    ...(owner ? [{ id: 'overview' as const, label: owner.label, icon: owner.icon }] : []),
    { id: 'library', label: 'Library' },
    { id: 'splats', label: 'Splats', count: splatCount },
    { id: 'history', label: 'History' },
    ...(showFriends ? [{ id: 'friends' as const, label: 'Friends' }] : []),
  ];
  return (
    <nav className="feed-tabs pa-tabs" aria-label="Profile">
      {tabs.map(t => (
        <button
          key={t.id}
          type="button"
          className={`feed-tab ${tab === t.id ? 'active' : ''}`}
          aria-current={tab === t.id ? 'page' : undefined}
          onClick={() => onTabChange(t.id)}
        >
          {t.icon && <span className="po-tab-avatar">{t.icon}</span>}
          {t.label}
          {t.count ? <span className="feed-tab-count">{t.count}</span> : null}
        </button>
      ))}
    </nav>
  );
};

export const ProfileActivity: React.FC<ProfileActivityProps> = ({ tab, tree, library, libraryTracks, rateScale, accent }) => {
  if (tab === 'history') return <HistoryTab library={library} scale={rateScale} accent={accent} />;
  if (tab === 'splats') return <SplatsTab tree={tree} library={library} libraryTracks={libraryTracks} scale={rateScale} accent={accent} />;
  return null;
};
