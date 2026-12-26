import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Flame, FolderPlus, PenLine, Star, Ticket, UserPlus } from 'lucide-react';
import type { RateScale } from '../types';
import { formatRatingShort } from '../ratingUtils';
import {
  fetchActivity,
  fetchAuthMe,
  fetchFriendRatings,
  type ActivityItem,
  type FriendRating,
  type FriendRatingsQuery,
} from '../api';
import { CoverArt } from './CoverArt';
import { subjectArtNeed } from '../services/artHeal';
import { ReactionBar } from './social/SocialPieces';
import { onViewerChange } from '../services/viewerCaches';
import { LIVE_STATUS_TEXT, liveDateText } from '../services/live';
import { openLiveEvent } from './live/liveStore';
import './SocialActivity.css';

/**
 * Social phase 2: what the people you follow think and do. The ratings strip sits in album, artist
 * and track headers; the Activity page lives in the Index under Social. Both only ever show what each
 * person lets you see (the server applies their privacy settings and blocks).
 */

const OPEN_PROFILE_EVENT = 'yama:open-profile';
const SIGN_IN_EVENT = 'yama:sign-in';
const openProfile = (username: string) => window.dispatchEvent(new CustomEvent(OPEN_PROFILE_EVENT, { detail: username }));

const dateOf = (raw: string | null | undefined) => {
  if (!raw) return null;
  const d = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};
const shortDate = (raw: string | null | undefined) => {
  const d = dateOf(raw);
  if (!d) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', year: 'numeric' });
};

// ------------------------------------------------------------------ friends' ratings strip

const ratingsCache = new Map<string, { at: number; data: { people: FriendRating[]; count: number; avg: number | null } }>();
const RATINGS_TTL = 60_000;

/** Drops the cached strips, e.g. after following someone. */
export const clearFriendRatingsCache = () => ratingsCache.clear();
onViewerChange(clearFriendRatingsCache);

export function useFriendRatings(query: FriendRatingsQuery | null, enabled: boolean) {
  const key = query && enabled ? JSON.stringify(query) : '';
  const [data, setData] = useState<{ key: string; people: FriendRating[]; count: number; avg: number | null } | null>(null);
  useEffect(() => {
    if (!key || !query) return;
    const hit = ratingsCache.get(key);
    if (hit && Date.now() - hit.at < RATINGS_TTL) {
      setData({ key, ...hit.data });
      return;
    }
    let live = true;
    fetchFriendRatings(query)
      .then(res => {
        ratingsCache.set(key, { at: Date.now(), data: res });
        if (live) setData({ key, ...res });
      })
      .catch(() => live && setData({ key, people: [], count: 0, avg: null }));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return data && data.key === key ? data : null;
}

/**
 * "People you follow · avg 7.8 · 4 rated" with up to five faces. Opens a list of each person's
 * rating on your scale, their Standouts and when. Renders nothing when no one you follow rated it.
 */
export const FriendsRatingsStrip: React.FC<{
  query: FriendRatingsQuery | null;
  scale: RateScale;
  signedIn: boolean;
  className?: string;
}> = ({ query, scale, signedIn, className = '' }) => {
  const data = useFriendRatings(query, signedIn && Boolean(query?.name));
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = btnRef.current?.getBoundingClientRect();
      if (!r) return;
      const width = Math.min(300, window.innerWidth - 16);
      const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
      setPos({ top: r.bottom + 6, left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setOpen(false);
        }
        return;
      }
      const t = e.target as Node;
      if (!btnRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', close, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', close, true);
    };
  }, [open]);

  if (!data || data.count === 0) return null;
  const rated = data.people.filter(p => p.rating !== null).length;
  const picks = data.people.filter(p => p.isPick || p.standouts > 0).length;
  const faces = data.people.slice(0, 5);
  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`fr-strip ${className}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Ratings from people you follow"
        onClick={e => {
          e.stopPropagation();
          setOpen(o => !o);
        }}
      >
        <span className="fr-faces" aria-hidden="true">
          {faces.map(p => (
            <CoverArt key={p.username} src={p.avatarUrl || null} alt="" size={18} type="artist" seed={p.username} rounded="full" />
          ))}
        </span>
        <span className="fr-text">
          <span className="fr-label">People you follow</span>
          {data.avg !== null && (
            <>
              <span className="fr-dot">·</span>avg <b className="mono">{formatRatingShort(data.avg, scale)}</b>
            </>
          )}
          <span className="fr-dot">·</span>
          {rated > 0 ? `${rated} rated` : `${picks} Standout${picks === 1 ? '' : 's'}`}
        </span>
      </button>
      {open &&
        pos &&
        createPortal(
          <div ref={popRef} className="fr-pop" role="dialog" aria-label="Ratings from people you follow" style={{ top: pos.top, left: pos.left }}>
            <h3 className="fr-pop-label">People you follow</h3>
            <ul className="fr-pop-list">
              {data.people.map(p => (
                <li key={p.username}>
                  <button
                    type="button"
                    className="fr-row"
                    title={`Open @${p.username}`}
                    onClick={() => {
                      setOpen(false);
                      openProfile(p.username);
                    }}
                  >
                    <CoverArt src={p.avatarUrl || null} alt="" size={18} type="artist" seed={p.username} rounded="full" />
                    <span className="fr-row-name">{p.displayName || `@${p.username}`}</span>
                    {(p.isPick || p.standouts > 0) && (
                      <span className="fr-row-pick" title={p.isPick ? 'Standout' : `${p.standouts} Standout${p.standouts === 1 ? '' : 's'} on it`}>
                        <Flame size={11} fill="currentColor" />
                        {!p.isPick && p.standouts > 1 && <span className="mono">{p.standouts}</span>}
                      </span>
                    )}
                    <span className="fr-row-rating mono" title={p.fromTracks ? (p.works ? 'Average of what they rated by this artist' : 'Average of their track ratings') : undefined}>
                      {p.rating !== null ? formatRatingShort(p.rating, scale) : '—'}
                      {p.fromTracks && <span className="fr-row-approx">~</span>}
                    </span>
                    <span className="fr-row-date">{shortDate(p.ratedAt)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>,
          document.body
        )}
    </>
  );
};

// ------------------------------------------------------------------ Activity page

interface Digest {
  key: string;
  actor: ActivityItem['actor'];
  self: boolean;
  day: Date;
  items: ActivityItem[];
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const dayLabel = (d: Date) => {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(d) === dayKey(today)) return 'Today';
  if (dayKey(d) === dayKey(yesterday)) return 'Yesterday';
  const sameYear = d.getFullYear() === today.getFullYear();
  return d.toLocaleDateString(undefined, sameYear ? { weekday: 'short', month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
};

/** One digest per person per day, in feed order. */
function digests(items: ActivityItem[]): Digest[] {
  const out: Digest[] = [];
  const byKey = new Map<string, Digest>();
  for (const it of items) {
    const d = dateOf(it.createdAt) ?? new Date();
    const key = `${it.actor.username}|${dayKey(d)}`;
    let g = byKey.get(key);
    if (!g) {
      g = { key, actor: it.actor, self: it.self, day: d, items: [] };
      byKey.set(key, g);
      out.push(g);
    }
    g.items.push(it);
  }
  return out;
}

/** "rated 3 · 2 Standouts · new crate" */
function digestSummary(items: ActivityItem[]): string {
  const n = (k: ActivityItem['kind']) => items.filter(i => i.kind === k).length;
  const parts: string[] = [];
  const rated = n('rated');
  const picks = n('standout');
  const crates = n('crate');
  const notes = n('note');
  const follows = n('follow');
  const shows = n('show');
  if (rated) parts.push(`rated ${rated}`);
  if (picks) parts.push(`${picks} Standout${picks === 1 ? '' : 's'}`);
  if (crates) parts.push(crates === 1 ? 'new crate' : `${crates} new crates`);
  if (notes) parts.push(notes === 1 ? 'a note' : `${notes} notes`);
  if (shows) parts.push(shows === 1 ? 'a show' : `${shows} shows`);
  if (follows) parts.push(follows === 1 ? 'followed 1' : `followed ${follows}`);
  return parts.join(' · ');
}

const KIND_ICON: Record<ActivityItem['kind'], React.ReactNode> = {
  rated: <Star size={11} />,
  standout: <Flame size={11} />,
  crate: <FolderPlus size={11} />,
  note: <PenLine size={11} />,
  follow: <UserPlus size={11} />,
  show: <Ticket size={11} />,
};

const FeedLine: React.FC<{ item: ActivityItem; scale: RateScale }> = ({ item, scale }) => {
  const s = item.subject;
  const verb =
    item.kind === 'rated' ? 'rated' : item.kind === 'standout' ? 'Standout' : item.kind === 'crate' ? 'new crate' : item.kind === 'note' ? 'wrote on' : item.kind === 'show' ? (item.attending === 'going' ? 'going to' : item.attending === 'went' ? 'was at' : 'interested in') : 'followed';
  const name = item.kind === 'follow' ? `@${item.target?.username ?? ''}` : s.name || 'Untitled';
  const sub = item.kind === 'follow' ? '' : s.type === 'track' ? s.artist : s.type === 'album' ? s.artist : item.event ? [liveDateText(item.event.date), item.event.venue?.name, LIVE_STATUS_TEXT[item.event.status]].filter(Boolean).join(' · ') : '';
  const chips: string[] = [];
  if (item.context) {
    if (item.kind === 'standout' && item.context.youStandout) chips.push('you both Standout');
    else if (item.context.yourRating !== null) chips.push(`you rated it ${formatRatingShort(item.context.yourRating, scale)}`);
    else if (item.context.youStandout) chips.push('your Standout');
  }
  return (
    <li className={`af-line${item.kind === 'note' ? ' has-note' : ''}`}>
      <button
        type="button"
        className="af-line-btn"
        title={item.event ? `Open ${s.name}` : item.kind === 'follow' ? `Open @${item.target?.username}` : `Open @${item.actor.username}`}
        onClick={() => item.event ? openLiveEvent(item.event.id) : openProfile(item.kind === 'follow' && item.target ? item.target.username : item.actor.username)}
      >
        <span className={`af-kind is-${item.kind}`} aria-hidden="true">
          {KIND_ICON[item.kind]}
        </span>
        {item.kind === 'follow' ? (
          <CoverArt src={item.target?.avatarUrl || null} alt="" size={18} type="artist" seed={item.target?.username || ''} rounded="full" />
        ) : (
          <CoverArt
            src={s.cover || null}
            alt=""
            size={18}
            type={s.type === 'crate' ? 'folder' : s.type === 'artist' || s.type === 'event' ? 'artist' : 'album'}
            seed={s.name}
            rounded={s.type === 'artist' ? 'full' : 3}
            heal={s.type === 'event' ? null : subjectArtNeed(s)}
          />
        )}
        <span className="af-verb">{verb}</span>
        <span className="af-name">{name}</span>
        {sub && <span className="af-sub">{sub}</span>}
        {item.kind === 'rated' && s.rating !== null && <span className="af-rating mono">{formatRatingShort(s.rating, scale)}</span>}
      </button>
      {item.kind === 'note' && s.note && <p className="af-note">“{s.note}”</p>}
      {chips.length > 0 && (
        <div className="af-chips">
          {chips.map(c => (
            <span key={c} className="af-chip">
              {c}
            </span>
          ))}
        </div>
      )}
      {(item.kind === 'rated' || item.kind === 'standout' || item.kind === 'show') && s.exists && (s.type === 'album' || s.type === 'artist' || s.type === 'track' || s.type === 'event') && item.reactions && (
        <ReactionBar className="act-react" owner={item.actor.username} target={{ type: s.type, id: s.id }} summary={item.reactions} self={item.self} />
      )}
    </li>
  );
};

const DigestBlock: React.FC<{ digest: Digest; scale: RateScale; defaultOpen: boolean }> = ({ digest, scale, defaultOpen }) => {
  const [open, setOpen] = useState(defaultOpen);
  const single = digest.items.length === 1;
  const shown = open || single;
  const name = digest.self ? 'You' : digest.actor.displayName || `@${digest.actor.username}`;
  const covers = digest.items.filter(i => i.kind !== 'follow' && i.subject.cover).slice(0, 3);
  return (
    <li className={`af-digest${shown ? ' is-open' : ''}`}>
      <div className="af-head">
        <button
          type="button"
          className="af-who"
          title={`Open @${digest.actor.username}`}
          onClick={() => openProfile(digest.actor.username)}
        >
          <CoverArt src={digest.actor.avatarUrl || null} alt="" size={18} type="artist" seed={digest.actor.username} rounded="full" />
          <span className="af-who-name">{name}</span>
        </button>
        <button
          type="button"
          className="af-toggle"
          aria-expanded={shown}
          disabled={single}
          onClick={() => setOpen(o => !o)}
          title={single ? undefined : shown ? 'Collapse' : 'Show all'}
        >
          <span className="af-summary">{digestSummary(digest.items)}</span>
          {!shown && covers.length > 0 && (
            <span className="af-covers" aria-hidden="true">
              {covers.map(c => (
                <CoverArt key={c.id} src={c.subject.cover || null} alt="" size={16} type="album" seed={c.subject.name} rounded={2} heal={c.subject.type === 'event' ? null : subjectArtNeed(c.subject)} />
              ))}
            </span>
          )}
          <span className="af-day">{dayLabel(digest.day)}</span>
          {!single && <ChevronRight size={12} className="af-chevron" aria-hidden="true" />}
        </button>
      </div>
      {shown && (
        <ul className="af-lines">
          {digest.items.map(it => (
            <FeedLine key={it.id} item={it} scale={scale} />
          ))}
        </ul>
      )}
    </li>
  );
};

export const ActivityPage: React.FC<{ scale: RateScale }> = ({ scale }) => {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const loadingRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    fetchAuthMe()
      .then(res => live && setSignedIn(Boolean(res?.authenticated)))
      .catch(() => live && setSignedIn(false));
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(async (before: string) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const res = await fetchActivity(before, 40);
      setItems(prev => {
        const seen = new Set(prev.map(i => i.id));
        return before ? [...prev, ...res.items.filter(i => !seen.has(i.id))] : res.items;
      });
      setNext(res.next);
      setLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load activity.');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (signedIn) void load('');
  }, [signedIn, load]);

  // Next page as the end scrolls into view
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !next) return;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting) && next) void load(next);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [next, load]);

  const groups = useMemo(() => digests(items), [items]);

  if (signedIn === null) return <p className="ix-intro">Loading…</p>;
  if (!signedIn)
    return (
      <div className="af-signin">
        <p className="ix-intro">Sign in to see what people you follow rate and make.</p>
        <button type="button" className="ix-settings-btn is-primary" onClick={() => window.dispatchEvent(new CustomEvent(SIGN_IN_EVENT))}>
          Sign in
        </button>
      </div>
    );
  return (
    <div className="af-page">
      {error && <p className="ss-error">{error}</p>}
      {!loaded && !error && <p className="ix-intro">Loading…</p>}
      {loaded && groups.length === 0 && (
        <p className="ix-intro">Nothing yet. Follow people to see what they rate, their Standouts and new crates here.</p>
      )}
      {groups.length > 0 && (
        <ul className="af-list">
          {groups.map((g, i) => (
            <DigestBlock key={g.key} digest={g} scale={scale} defaultOpen={i < 2} />
          ))}
        </ul>
      )}
      {next && (
        <div ref={sentinelRef} className="af-more">
          <button type="button" className="ix-settings-btn" disabled={loading} onClick={() => void load(next)}>
            {loading ? 'Loading…' : 'More'}
          </button>
        </div>
      )}
    </div>
  );
};
