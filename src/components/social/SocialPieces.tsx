/**
 * The people you follow, on every page: one shared set of pieces in the boxless page language.
 *
 *   <FollowFaces>          header: overlapping faces, their average, "N people" → the Following tab
 *   <StandoutCount>        a flame and a count beside a track people you follow marked as a Standout
 *   <PeopleOnPage>         an Overview section: rating gaps, who to ask, what they rated or added lately,
 *                          and (Recently Played) who played the same things this week
 *   <ReactionBar>          one-tap reactions on someone's rating or Standout
 *   <SocialSignInHint>     the one quiet line signed-out pages get
 *
 * Every piece renders nothing when there's nothing to say; the data comes from usePageSocial.
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, Crown, Flame, Heart, Repeat, SmilePlus, Snowflake, Zap } from 'lucide-react';
import type { RateScale } from '../../types';
import { formatRatingShort } from '../../ratingUtils';
import { setReaction, type FriendRating, type PageSocialData, type PageSocialRecent, type SocialPerson } from '../../api';
import { EMPTY_REACTIONS, REACTIONS, gapOnScale, type ReactionKey, type ReactionSummary } from '../../services/socialEverywhere';
import { CoverArt } from '../CoverArt';
import { subjectArtNeed } from '../../services/artHeal';
import { openMusic, openProfileAt } from './profileNav';
import { patchPageSocial } from './pageSocial';
import './social.css';

const SIGN_IN_EVENT = 'yama:sign-in';
const who = (p: SocialPerson) => p.displayName || `@${p.username}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const ago = (raw: string) => {
  const d = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
  if (Number.isNaN(s)) return '';
  if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** A small hover card that floats over everything (headers clip their overflow). */
const useFloat = () => {
  const [at, setAt] = useState<{ x: number; y: number; below: boolean } | null>(null);
  const show = (el: Element) => {
    const r = el.getBoundingClientRect();
    const below = r.top < 64;
    setAt({ x: Math.min(Math.max(r.left + r.width / 2, 90), window.innerWidth - 90), y: below ? r.bottom + 8 : r.top - 8, below });
  };
  return { at, show, hide: () => setAt(null) };
};

const Float: React.FC<{ at: { x: number; y: number; below: boolean } | null; children: React.ReactNode }> = ({ at, children }) =>
  at
    ? createPortal(
        <div className={`sx-float${at.below ? ' is-below' : ''}`} role="tooltip" style={{ left: at.x, top: at.y }}>
          {children}
        </div>,
        document.body
      )
    : null;

// ------------------------------------------------------------------ signed out

export const SocialSignInHint: React.FC<{ what?: string; className?: string }> = ({ what = 'see what people you follow think', className = '' }) => (
  <p className={`sx-hint ${className}`}>
    <button type="button" onClick={() => window.dispatchEvent(new CustomEvent(SIGN_IN_EVENT))}>
      Sign in
    </button>{' '}
    to {what}.
  </p>
);

// ------------------------------------------------------------------ A. faces in the header

const FACE_MAX = 5;

/**
 * Overlapping faces, the average in large type, then "N people". A face's hover card says what that
 * person gave it (and the flame when it's their Standout). Clicking opens the page's Following tab.
 */
export const FollowFaces: React.FC<{
  ratings: PageSocialData['ratings'] | null | undefined;
  scale: RateScale;
  onOpen?: () => void;
  className?: string;
}> = ({ ratings, scale, onOpen, className = '' }) => {
  const float = useFloat();
  const [hover, setHover] = useState<FriendRating | null>(null);
  if (!ratings || ratings.count === 0) return null;
  const faces = ratings.people.slice(0, FACE_MAX);
  const extra = ratings.count - faces.length;
  const label = `${plural(ratings.count, 'person', 'people')} you follow${ratings.avg !== null ? `, average ${formatRatingShort(ratings.avg, scale)}` : ''}`;
  const body = (
    <>
      <span className="sf-faces">
        {faces.map(p => (
          <span
            key={p.username}
            className="sf-face"
            onPointerEnter={e => {
              setHover(p);
              float.show(e.currentTarget);
            }}
            onPointerLeave={() => {
              setHover(null);
              float.hide();
            }}
          >
            <CoverArt src={p.avatarUrl || null} alt="" size={24} type="artist" seed={p.username} rounded="full" />
            {(p.isPick || p.standouts > 0) && (
              <span className="sf-face-flame" aria-hidden="true">
                <Flame size={8} fill="currentColor" />
              </span>
            )}
          </span>
        ))}
        {extra > 0 && <span className="sf-face sf-more mono">+{extra}</span>}
      </span>
      {ratings.avg !== null && <span className="sf-avg mono">{formatRatingShort(ratings.avg, scale)}</span>}
      <span className="sf-count">{plural(ratings.count, 'person', 'people')}</span>
    </>
  );
  return (
    <>
      {onOpen ? (
        <button type="button" className={`sf ${className}`} aria-label={`${label}. Open Following`} onClick={e => (e.stopPropagation(), onOpen())}>
          {body}
        </button>
      ) : (
        <span className={`sf ${className}`} aria-label={label}>
          {body}
        </span>
      )}
      <Float at={hover ? float.at : null}>
        {hover && (
          <span className="sf-tip">
            <b>{who(hover)}</b>
            <span className="sf-tip-score mono">
              {hover.rating !== null ? formatRatingShort(hover.rating, scale) : 'No score'}
              {hover.fromTracks && hover.rating !== null && <span className="sf-tip-approx">~</span>}
            </span>
            {(hover.isPick || hover.standouts > 0) && (
              <span className="sf-tip-flame" title="Standout">
                <Flame size={11} fill="currentColor" />
                {!hover.isPick && hover.standouts > 1 ? <span className="mono">{hover.standouts}</span> : null}
              </span>
            )}
          </span>
        )}
      </Float>
    </>
  );
};

// ------------------------------------------------------------------ 1. Standout for N people

export const StandoutCount: React.FC<{ fact: { count: number; people: SocialPerson[] } | undefined; className?: string }> = ({ fact, className = '' }) => {
  const float = useFloat();
  if (!fact || fact.count === 0) return null;
  const names = fact.people.map(who);
  const line =
    fact.count === 1
      ? `A Standout for ${names[0]}`
      : `A Standout for ${names.slice(0, 3).join(', ')}${fact.count > 3 ? ` and ${fact.count - 3} more` : ''}`;
  return (
    <>
      <span
        className={`sx-standout ${className}`}
        aria-label={line}
        onPointerEnter={e => float.show(e.currentTarget)}
        onPointerLeave={float.hide}
      >
        <Flame size={10} fill="currentColor" aria-hidden="true" />
        <span className="mono">{fact.count}</span>
      </span>
      <Float at={float.at}>
        <span className="sx-standout-tip">
          <span className="sx-standout-faces">
            {fact.people.slice(0, 4).map(p => (
              <CoverArt key={p.username} src={p.avatarUrl || null} alt="" size={16} type="artist" seed={p.username} rounded="full" />
            ))}
          </span>
          {line}
        </span>
      </Float>
    </>
  );
};

// ------------------------------------------------------------------ 6. reactions

const REACTION_ICON: Record<ReactionKey, React.ReactNode> = {
  banger: <Zap size={11} />,
  love: <Heart size={11} />,
  repeat: <Repeat size={11} />,
  chills: <Snowflake size={11} />,
  classic: <Crown size={11} />,
};

/**
 * Chips for the reactions someone's rating got, and (unless it's your own) a button to add yours.
 * Tapping your own chip takes it back; picking another swaps it. Saved at once, rolled back if refused.
 */
export const ReactionBar: React.FC<{
  owner: string;
  target: { type: 'album' | 'artist' | 'track' | 'event'; id: string } | undefined;
  summary: ReactionSummary | undefined;
  /** Your own rating: counts only, nothing to tap. */
  self?: boolean;
  className?: string;
}> = ({ owner, target, summary, self = false, className = '' }) => {
  const [state, setState] = useState<ReactionSummary>(summary ?? EMPTY_REACTIONS);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => setState(summary ?? EMPTY_REACTIONS), [summary]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', close, true);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('keydown', close, true);
    };
  }, [open]);
  if (!target) return null;
  if (self && state.total === 0) return null;

  const pick = async (key: ReactionKey | null) => {
    setOpen(false);
    const before = state;
    const counts = { ...state.counts };
    if (state.mine) counts[state.mine] = Math.max(0, (counts[state.mine] || 0) - 1);
    if (key) counts[key] = (counts[key] || 0) + 1;
    for (const k of Object.keys(counts) as ReactionKey[]) if (!counts[k]) delete counts[k];
    const optimistic = { counts, total: Object.values(counts).reduce((a, b) => a + (b || 0), 0), mine: key };
    setState(optimistic);
    setError('');
    try {
      const res = await setReaction({ owner, subjectType: target.type, subjectId: target.id, reaction: key });
      setState(res.reactions);
      // Other pieces showing the same rating (the cached page summary) follow along
      patchPageSocial(data => {
        if (!data.ratings?.people.some(p => p.username === owner && p.target?.id === target.id)) return null;
        return {
          ...data,
          ratings: {
            ...data.ratings,
            people: data.ratings.people.map(p => (p.username === owner && p.target?.id === target.id ? { ...p, reactions: res.reactions } : p)),
          },
        };
      });
    } catch (err) {
      setState(before);
      setError(err instanceof Error ? err.message : 'Not saved');
      window.setTimeout(() => setError(''), 3500);
    }
  };

  const shown = REACTIONS.filter(r => (state.counts[r.key] || 0) > 0);
  return (
    <div ref={wrapRef} className={`sr ${className}`} onClick={e => e.stopPropagation()}>
      {shown.map(r => {
        const mine = state.mine === r.key;
        return (
          <button
            key={r.key}
            type="button"
            className={`sr-chip${mine ? ' is-mine' : ''}`}
            disabled={self}
            aria-pressed={mine}
            title={self ? `${r.label} · ${state.counts[r.key]}` : mine ? `${r.label}: tap to take it back` : r.label}
            onClick={() => void pick(mine ? null : r.key)}
          >
            {REACTION_ICON[r.key]}
            <span className="mono">{state.counts[r.key]}</span>
          </button>
        );
      })}
      {!self && (
        <button
          type="button"
          className={`sr-add${open ? ' is-open' : ''}`}
          aria-label="React"
          aria-expanded={open}
          title="React"
          onClick={() => setOpen(o => !o)}
        >
          <SmilePlus size={12} />
        </button>
      )}
      {open && (
        <div className="sr-pick" role="menu" aria-label="Reactions">
          {REACTIONS.map(r => (
            <button
              key={r.key}
              type="button"
              role="menuitemradio"
              aria-checked={state.mine === r.key}
              className={`sr-pick-btn${state.mine === r.key ? ' is-mine' : ''}`}
              onClick={() => void pick(state.mine === r.key ? null : r.key)}
            >
              {REACTION_ICON[r.key]}
              <span>{r.label}</span>
            </button>
          ))}
        </div>
      )}
      {error && (
        <span className="sr-err" role="alert">
          {error}
        </span>
      )}
    </div>
  );
};

// ------------------------------------------------------------------ the Overview section

const Head: React.FC<{ title: string; action?: { label: string; onClick: () => void } }> = ({ title, action }) => (
  <div className="pg-h">
    <h3>{title}</h3>
    {action && (
      <button type="button" className="pg-h-action" onClick={action.onClick}>
        {action.label}
        <ChevronRight size={13} />
      </button>
    )}
  </div>
);

/** 2. "You and @sam differ by 3★": opens their Taste tab. */
export const GapChips: React.FC<{ gaps: PageSocialData['gaps']; scale: RateScale }> = ({ gaps, scale }) =>
  gaps.length === 0 ? null : (
    <div className="sx-gaps">
      {gaps.map(g => (
        <button
          key={g.person.username}
          type="button"
          className="sx-gap"
          title={`@${g.person.username} gave it ${formatRatingShort(g.theirs, scale)}, you gave it ${formatRatingShort(g.yours, scale)}. Open your taste match`}
          onClick={() => openProfileAt(g.person.username, 'taste')}
        >
          <CoverArt src={g.person.avatarUrl || null} alt="" size={18} type="artist" seed={g.person.username} rounded="full" />
          <span>
            You and <b>@{g.person.username}</b> differ by <b className="mono">{gapOnScale(g.diff, scale)}</b>
          </span>
          <span className={`sx-gap-dir ${g.diff > 0 ? 'is-up' : 'is-down'}`} aria-hidden="true">
            {g.diff > 0 ? 'they’re higher' : 'they’re lower'}
          </span>
        </button>
      ))}
    </div>
  );

const recentLine = (f: PageSocialRecent, scale: RateScale) =>
  f.kind === 'added'
    ? `added ${f.tracks && f.tracks > 1 ? plural(f.tracks, 'track') : 'it'}`
    : f.kind === 'standout'
      ? 'made it a Standout'
      : f.rating !== null
        ? `rated ${formatRatingShort(f.rating, scale)}`
        : 'rated it';

/** 3. What they rated or added in this page's scope lately: a row of covers. */
export const RecentFromFollowing: React.FC<{ recent: PageSocialRecent[]; scale: RateScale }> = ({ recent, scale }) =>
  recent.length === 0 ? null : (
    <ul className="pg-shelf sx-recent">
      {recent.map((f, i) => (
        <li key={`${f.person.username}:${f.type}:${f.name}:${i}`}>
          <button
            type="button"
            className="pg-tile is-link sx-recent-tile"
            title={`${f.name}${f.artist ? ` · ${f.artist}` : ''}: @${f.person.username} ${recentLine(f, scale)}`}
            onClick={() => openMusic({ type: f.type, name: f.name, artist: f.artist, album: f.album, cover: f.cover })}
          >
            <span className="sx-recent-art">
              <CoverArt src={f.cover || null} alt="" size={112} type={f.type === 'artist' ? 'artist' : 'album'} seed={f.album || f.name} rounded={f.type === 'artist' ? 'full' : 8} heal={subjectArtNeed(f)} />
              <span className="sx-recent-who">
                <CoverArt src={f.person.avatarUrl || null} alt="" size={22} type="artist" seed={f.person.username} rounded="full" />
              </span>
              {f.kind === 'standout' && (
                <span className="sx-recent-flame" aria-hidden="true">
                  <Flame size={10} fill="currentColor" />
                </span>
              )}
            </span>
            <span className="pg-tile-title">{f.name}</span>
            <span className="pg-tile-sub">
              @{f.person.username} {recentLine(f, scale)} · {ago(f.at)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

/** 5. Who to ask, on things you haven't rated. */
export const WhoToAsk: React.FC<{ ask: PageSocialData['ask'] }> = ({ ask }) =>
  ask.length === 0 ? null : (
    <ul className="pg-rows sx-ask">
      {ask.map(a => (
        <li key={a.person.username}>
          <button type="button" className="pg-row is-link" onClick={() => openProfileAt(a.person.username)}>
            <CoverArt src={a.person.avatarUrl || null} alt="" size={34} type="artist" seed={a.person.username} rounded="full" />
            <span className="pg-row-text">
              <span className="pg-row-title">
                <b>@{a.person.username}</b> {a.line}
              </span>
              {a.person.displayName && <span className="pg-row-sub">{a.person.displayName}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

/** Recently Played: people you follow who played the same things this week. */
export const AlsoPlayed: React.FC<{ rows: PageSocialData['alsoPlayed'] }> = ({ rows }) =>
  rows.length === 0 ? null : (
    <ul className="pg-rows sx-played">
      {rows.map(r => (
        <li key={r.person.username}>
          <button type="button" className="pg-row is-link" onClick={() => openProfileAt(r.person.username, 'splats')}>
            <CoverArt src={r.person.avatarUrl || null} alt="" size={34} type="artist" seed={r.person.username} rounded="full" />
            <span className="pg-row-text">
              <span className="pg-row-title">
                <b>@{r.person.username}</b> also played {plural(r.shared, 'of these', 'of these')}
              </span>
              <span className="pg-row-sub">{r.items.map(i => i.name).join(' · ')}</span>
            </span>
            <span className="sx-played-covers" aria-hidden="true">
              {r.items.slice(0, 3).map((i, n) => (
                <CoverArt key={`${i.name}:${n}`} src={i.cover || null} alt="" size={26} type="album" seed={i.name} rounded={4} />
              ))}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

/**
 * The people you follow, as Overview sections: gaps between your ratings, who to ask, what they rated
 * or added lately, and on Recently Played who played the same things. Nothing when there's nothing.
 */
export const PeopleOnPage: React.FC<{
  data: PageSocialData | null;
  scale: RateScale;
  /** "All" opens the Following tab, where there is one. */
  onOpenFollowing?: () => void;
  recentTitle?: string;
}> = ({ data, scale, onOpenFollowing, recentTitle = 'Lately from people you follow' }) => {
  if (!data) return null;
  const { gaps, ask, recent, alsoPlayed } = data;
  if (!gaps.length && !ask.length && !recent.length && !alsoPlayed.length) return null;
  return (
    <>
      {(gaps.length > 0 || ask.length > 0) && (
        <section className="pg-sec sx-sec">
          <Head title={ask.length ? 'Worth asking' : 'Where you differ'} action={onOpenFollowing && data.ratings?.count ? { label: 'Following', onClick: onOpenFollowing } : undefined} />
          <GapChips gaps={gaps} scale={scale} />
          <WhoToAsk ask={ask} />
        </section>
      )}
      {alsoPlayed.length > 0 && (
        <section className="pg-sec sx-sec">
          <Head title="Also played this week" />
          <AlsoPlayed rows={alsoPlayed} />
        </section>
      )}
      {recent.length > 0 && (
        <section className="pg-sec sx-sec">
          <Head title={recentTitle} />
          <RecentFromFollowing recent={recent} scale={scale} />
        </section>
      )}
    </>
  );
};

/** For the Tracks table title cell: the shared hook gives the data; this just finds the fact. */
export const standoutFor = (data: PageSocialData | null, trackId: number | string) => data?.standouts[String(trackId)];

