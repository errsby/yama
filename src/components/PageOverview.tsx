/**
 * Profile-style tabs for library pages. Artist, album and crate pages open on Tracks (the track table,
 * rendered by App); Overview, Discography and Following are drawn here in the boxless profile language:
 * a side rail of facts and chips, a strip of big numbers, rows that light up and shelves of covers.
 * Recently Played gets the same with its Log first. Everything comes from the library on screen; the
 * one network call is the full discography, asked for with a button.
 */
import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronRight, Disc3, Flame, Layers, Star, Tag } from 'lucide-react';
import type { LibraryNode, RateScale, Track } from '../types';
import type { ArtistMemberRelation, ArtistProfileData } from '../services/artistProfileShared';
import { isRecentlyPlayedNodeId } from '../types';
import { formatRatingShort, isRated, REVIEW_CRITERIA_DEFS } from '../ratingUtils';
import { flattenTracks, getAllNodes } from '../utils';
import { fetchCatalogArtistDetails, fetchPagePicks, savePagePicks, searchCatalog, type FriendRating, type FriendRatingsQuery } from '../api';
import { PAGE_PICK_LIMIT, resolvePicks, withPagePicks, type PagePickList, type PagePicks } from '../services/pagePicks';
import { PickEditor, type PickOption } from './ProfileEditor';
import './ProfileEditor.css';
import {
  decadeSpread,
  groupDiscography,
  listeningStats,
  mergeDiscography,
  playCounts,
  recentlyAdded,
  releaseKey,
  releaseKind,
  artistReleases,
  songKey,
  summarizeTracks,
  topBy,
  type Release,
  type TopEntry,
} from '../services/pageStats';
import { primaryArtistKey } from '../services/matchKeys';
import { artNeedKey, nodeArtNeed, useHealedArt, type ArtNeed } from '../services/artHeal';
import { useFriendRatings } from './SocialActivity';
import { PeopleOnPage, ReactionBar, SocialSignInHint, StandoutCount } from './social/SocialPieces';
import type { PageSocialData } from '../api';
import { CoverArt } from './CoverArt';
import { onViewerChange } from '../services/viewerCaches';
import './PageOverview.css';

// Loads with the first artist page, after it is up
const ArtistShows = lazy(() => import('./live/LiveSections').then(m => ({ default: m.ArtistShows })));

export type PageTab = 'tracks' | 'overview' | 'discography' | 'following';

/** Which pages get the tab row: albums, artists and crates (not profiles, not single Discover tracks). */
export const hasPageTabs = (node: LibraryNode | null | undefined): node is LibraryNode =>
  Boolean(node) && node!.type !== 'Profile' && !node!.id.startsWith('discover:track:');

export function pageTabsFor(node: LibraryNode, signedIn: boolean): Array<{ id: PageTab; label: string }> {
  if (isRecentlyPlayedNodeId(node.id)) return [{ id: 'tracks', label: 'Log' }, { id: 'overview', label: 'Overview' }];
  const tabs: Array<{ id: PageTab; label: string }> = [{ id: 'tracks', label: 'Tracks' }, { id: 'overview', label: 'Overview' }];
  if (node.type === 'Artist') tabs.push({ id: 'discography', label: 'Discography' });
  if (signedIn && (node.type === 'Artist' || node.type === 'Album')) tabs.push({ id: 'following', label: 'Following' });
  return tabs;
}

export const PageTabs: React.FC<{ node: LibraryNode; tab: PageTab; signedIn: boolean; onTabChange: (tab: PageTab) => void }> = ({
  node,
  tab,
  signedIn,
  onTabChange,
}) => (
  <nav className="feed-tabs pa-tabs pg-tabs" aria-label="Page">
    {pageTabsFor(node, signedIn).map(t => (
      <button
        key={t.id}
        type="button"
        className={`feed-tab ${tab === t.id ? 'active' : ''}`}
        aria-current={tab === t.id ? 'page' : undefined}
        onClick={() => onTabChange(t.id)}
      >
        {t.label}
      </button>
    ))}
  </nav>
);

// ------------------------------------------------------------------ small pieces

const fmtNum = (n: number) => n.toLocaleString();
const fmtTime = (sec: number) => {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 100 ? `${h}h ${m % 60}m` : `${fmtNum(h)}h`;
};
const fmtDate = (raw: string | null | undefined) => {
  if (!raw) return '';
  const d = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};
const plural = (n: number, one: string, many = `${one}s`) => `${fmtNum(n)} ${n === 1 ? one : many}`;

const Sec: React.FC<{ title: string; action?: { label: string; onClick: () => void }; className?: string; children: React.ReactNode }> = ({
  title,
  action,
  className = '',
  children,
}) => (
  <section className={`pg-sec ${className}`}>
    <div className="pg-h">
      <h3>{title}</h3>
      {action && (
        <button type="button" className="pg-h-action" onClick={action.onClick}>
          {action.label}
          <ChevronRight size={13} />
        </button>
      )}
    </div>
    {children}
  </section>
);

/** A sideways row of covers; fades at the edge while there is more to scroll. */
const Shelf: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      el.classList.toggle('is-overflowing', el.scrollWidth > el.clientWidth + 2);
      el.classList.toggle('at-end', el.scrollLeft + el.clientWidth >= el.scrollWidth - 2);
    };
    update();
    const shelfObserver = new ResizeObserver(update);
    shelfObserver.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    return () => {
      shelfObserver.disconnect();
      el.removeEventListener('scroll', update);
    };
  }, []);
  return (
    <ul ref={ref} className="pg-shelf">
      {children}
    </ul>
  );
};

const Tile: React.FC<{ cover: string; title: string; sub?: string; type?: string; seed?: string; dim?: boolean; onClick?: () => void; wide?: boolean; heal?: ArtNeed | null }> = ({
  cover,
  title,
  sub,
  type = 'album',
  seed,
  dim,
  onClick,
  wide,
  heal,
}) => (
  <li>
    <button type="button" className={`pg-tile${onClick ? ' is-link' : ''}${dim ? ' is-dim' : ''}${wide ? ' is-wide' : ''}`} onClick={onClick} disabled={!onClick} title={sub ? `${title} · ${sub}` : title}>
      <CoverArt src={cover || null} alt="" size={wide ? 136 : 112} type={type} seed={seed || title} rounded={type === 'artist' ? 'full' : 8} heal={heal} />
      <span className="pg-tile-title">{title}</span>
      {sub && <span className="pg-tile-sub">{sub}</span>}
    </button>
  </li>
);

type Stat = { label: string; value: string; onClick?: () => void };
const Stats: React.FC<{ items: Stat[] }> = ({ items }) => (
  <div className="pg-stats">
    {items.map(s =>
      s.onClick ? (
        <button key={s.label} type="button" className="pg-stat is-link" onClick={s.onClick}>
          <span className="pg-stat-value">{s.value}</span>
          <span className="pg-stat-label">{s.label}</span>
        </button>
      ) : (
        <div key={s.label} className="pg-stat">
          <span className="pg-stat-value">{s.value}</span>
          <span className="pg-stat-label">{s.label}</span>
        </div>
      )
    )}
  </div>
);

const Chips: React.FC<{ items: string[] }> = ({ items }) =>
  items.length ? (
    <ul className="pg-chips">
      {items.map(c => (
        <li key={c} className="pg-chip">
          <span className="pg-chip-dot" />
          {c}
        </li>
      ))}
    </ul>
  ) : null;

const Decades: React.FC<{ data: Array<[string, number]> }> = ({ data }) => {
  if (data.length < 2) return null;
  const max = Math.max(1, ...data.map(d => d[1]));
  return (
    <div className="pg-bars" aria-label="Tracks by decade">
      {data.map(([label, n]) => (
        <div key={label} className="pg-bar" title={`${label}: ${plural(n, 'track')}`}>
          <span className="pg-bar-fill" style={{ height: `${Math.max(6, Math.round((n / max) * 100))}%` }} />
          <span className="pg-bar-label">{label.replace(/^\d\d/, "'")}</span>
        </div>
      ))}
    </div>
  );
};

/** Bars for counts with short labels (weekdays, hours). */
const Bars: React.FC<{ values: number[]; labels: string[]; title: (i: number) => string; every?: number }> = ({ values, labels, title, every = 1 }) => {
  const max = Math.max(1, ...values);
  return (
    <div className="pg-bars is-dense">
      {values.map((v, i) => (
        <div key={i} className="pg-bar" title={title(i)}>
          <span className="pg-bar-fill" style={{ height: `${v ? Math.max(6, Math.round((v / max) * 100)) : 2}%` }} />
          <span className="pg-bar-label">{i % every === 0 ? labels[i] : ''}</span>
        </div>
      ))}
    </div>
  );
};

const Rows: React.FC<{ children: React.ReactNode }> = ({ children }) => <ul className="pg-rows">{children}</ul>;

const Row: React.FC<{
  rank?: number;
  cover?: string;
  coverType?: string;
  seed?: string;
  title: string;
  sub?: string;
  end?: React.ReactNode;
  onClick?: () => void;
}> = ({ rank, cover, coverType = 'album', seed, title, sub, end, onClick }) => {
  const body = (
    <>
      {rank !== undefined && <span className="pg-rank">{rank}</span>}
      {cover !== undefined && <CoverArt src={cover || null} alt="" size={34} type={coverType} seed={seed || title} rounded={coverType === 'artist' ? 'full' : 6} />}
      <span className="pg-row-text">
        <span className="pg-row-title">{title}</span>
        {sub && <span className="pg-row-sub">{sub}</span>}
      </span>
      {end !== undefined && <span className="pg-row-end">{end}</span>}
    </>
  );
  return (
    <li>
      {onClick ? (
        <button type="button" className="pg-row is-link" onClick={onClick}>
          {body}
        </button>
      ) : (
        <div className="pg-row">{body}</div>
      )}
    </li>
  );
};

const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="pg-empty">{children}</p>;

// ------------------------------------------------------------------ your own picks for a top list

// One copy of the picks for the whole app; read once per sign-in state, saved a moment after each change
let picksState: { owner: string; picks: PagePicks } | null = null;
let picksLoadingOwner: string | null = null;
/** The owner the app is showing now: only its load is kept. */
let picksWanted = '';
const picksListeners = new Set<() => void>();
let saveTimer: number | null = null;
// Picks belong to an account: the next account in this browser loads its own
let picksViewer = 0;
onViewerChange(() => {
  picksViewer += 1;
  picksState = null;
  picksLoadingOwner = null;
  picksListeners.forEach(l => l());
});

function usePagePicks(signedIn: boolean) {
  // A new viewer (sign in, out or another account) counts as a new owner, so their picks load
  const owner = `${signedIn ? 'account' : 'local'}:${picksViewer}`;
  const [, bump] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    const listener = () => bump(n => n + 1);
    picksListeners.add(listener);
    picksWanted = owner;
    if (picksState?.owner !== owner && picksLoadingOwner !== owner) {
      const viewer = picksViewer;
      picksLoadingOwner = owner;
      fetchPagePicks()
        .catch(() => ({}))
        .then(picks => {
          // A load started for the last account is dropped
          if (viewer !== picksViewer || owner !== picksWanted) return;
          picksState = { owner, picks };
          picksListeners.forEach(l => l());
        })
        .finally(() => {
          if (picksLoadingOwner === owner) picksLoadingOwner = null;
        });
    }
    return () => {
      picksListeners.delete(listener);
    };
  }, [owner]);
  const picks = picksState?.owner === owner ? picksState.picks : {};
  const setList = (pageId: string, list: PagePickList, keys: string[]) => {
    // Saving before the picks have loaded would replace them all with this one list
    if (picksState?.owner !== owner) {
      setError('Your picks are still loading. Try again in a moment.');
      return;
    }
    const next = withPagePicks(picks, pageId, list, keys);
    picksState = { owner, picks: next };
    picksListeners.forEach(l => l());
    setError('');
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      saveTimer = null;
      savePagePicks(next).catch(err => setError(err instanceof Error ? err.message : 'Could not save your picks'));
    }, 400);
  };
  return { picks, setList, error };
}

/**
 * A top list you can take over: automatic by default, or your own picks in your order. Pick opens the
 * profile editor's picker in place; every change is kept straight away.
 */
const PickSec: React.FC<{
  title: string;
  editable: boolean;
  picked: boolean;
  chosen: string[];
  autoKeys: string[];
  options: PickOption[];
  label: string;
  error?: string;
  onChange: (keys: string[]) => void;
  children: React.ReactNode;
}> = ({ title, editable, picked, chosen, autoKeys, options, label, error, onChange, children }) => {
  const [editing, setEditing] = useState(false);
  const mine = chosen.length > 0;
  return (
    <section className={`pg-sec pg-pick-sec${editing ? ' is-editing' : ''}`}>
      <div className="pg-h">
        <h3>{title}</h3>
        {picked && !editing && <span className="pg-h-note">Your picks</span>}
        {editable && (
          <button type="button" className="pg-h-action" onClick={() => setEditing(e => !e)} aria-expanded={editing}>
            {editing ? 'Done' : 'Pick'}
          </button>
        )}
      </div>
      {editing ? (
        <div className="pg-pick-edit">
          <span className="pe-seg" role="group" aria-label={`What fills ${title}`}>
            <button type="button" className={!mine ? 'is-on' : ''} aria-pressed={!mine} onClick={() => onChange([])}>
              Auto
            </button>
            <button type="button" className={mine ? 'is-on' : ''} aria-pressed={mine} onClick={() => !mine && onChange(autoKeys.slice(0, PAGE_PICK_LIMIT))}>
              Your picks
            </button>
          </span>
          {mine ? (
            <PickEditor label={label} options={options} chosen={chosen} limit={PAGE_PICK_LIMIT} onChange={onChange} />
          ) : (
            <p className="pe-hint">Worked out from what this page holds. Choose Your picks to set your own.</p>
          )}
          {error && <p className="pe-hint" role="alert">{error}</p>}
        </div>
      ) : (
        children
      )}
    </section>
  );
};

// ------------------------------------------------------------------ the page

export interface PageOverviewProps {
  node: LibraryNode;
  tab: Exclude<PageTab, 'tracks'>;
  tree: LibraryNode[];
  /** The Recently Played log (newest first), for play counts and the listening overview. */
  plays: Track[];
  scale: RateScale;
  signedIn: boolean;
  friendsQuery: FriendRatingsQuery | null;
  /** Opens a library page or a Discover album. */
  onOpenNode: (node: LibraryNode) => void;
  /** Shows a track in the Tracks tab. */
  onOpenTrack: (track: Track) => void;
  /** Edit this crate (name, cover); absent for read-only pages. */
  onEdit?: () => void;
  /** An artist page's profile from Yama's catalogue (bio, members, links), read when Overview opens. */
  artistProfile?: ArtistProfileData | null;
  artistProfileLoading?: boolean;
  /** Opens another artist (a member, a related artist). */
  onOpenArtist?: (name: string) => void;
  /** The people you follow on this page (one summary per page, from App). */
  social?: PageSocialData | null;
  /** Signed out: one quiet line instead. */
  socialHint?: boolean;
  onOpenFollowing?: () => void;
}

/** The people-you-follow sections of an Overview, or the sign-in line. */
const SocialBlock: React.FC<PageOverviewProps & { recentTitle?: string }> = ({ node, social, socialHint, scale, signedIn, onOpenFollowing, recentTitle }) => {
  if (socialHint) return node.type === 'Artist' || node.type === 'Album' ? <SocialSignInHint className="pg-social-hint" /> : null;
  const hasFollowing = pageTabsFor(node, signedIn).some(t => t.id === 'following');
  return <PeopleOnPage data={social ?? null} scale={scale} onOpenFollowing={hasFollowing ? onOpenFollowing : undefined} recentTitle={recentTitle} />;
};

export const PageOverview: React.FC<PageOverviewProps> = props => {
  const { node, tab } = props;
  let body: React.ReactNode = null;
  if (tab === 'following') body = <FollowingTab {...props} />;
  else if (tab === 'discography') body = <DiscographyTab {...props} />;
  else if (isRecentlyPlayedNodeId(node.id)) body = <ListeningOverview {...props} />;
  else if (node.type === 'Artist') body = <ArtistOverview {...props} />;
  else if (node.type === 'Album') body = <AlbumOverview {...props} />;
  else body = <CrateOverview {...props} />;
  return (
    // Clicks stay here: the page behind clears the track selection on a click, which a row here just set
    <div className="pg-wrap page-enter" key={`${node.id}:${tab}`} onClick={e => e.stopPropagation()}>
      {body}
    </div>
  );
};

/** Your own rating, criteria, tags and notes for an album or artist. */
const YourTake: React.FC<{ node: LibraryNode; scale: RateScale }> = ({ node, scale }) => {
  const criteria = Object.entries(node.review_criteria || {}).filter(([, v]) => typeof v === 'number');
  const tags = (node.review_tags || []).filter(Boolean);
  const notes = node.review_notes?.trim();
  const hasRating = isRated(node.rating);
  if (!hasRating && !criteria.length && !tags.length && !notes) {
    return (
      <Sec title="Your take">
        <Empty>Not rated yet. Rate it from the header.</Empty>
      </Sec>
    );
  }
  return (
    <Sec title="Your take">
      {hasRating && (
        <div className="pg-take">
          <span className="pg-take-score">
            <Star size={13} fill="currentColor" />
            {formatRatingShort(node.rating, scale)}
          </span>
          {node.rated_at && <span className="pg-take-date">{fmtDate(node.rated_at)}</span>}
        </div>
      )}
      {criteria.length > 0 && (
        <ul className="pg-facts">
          {criteria.map(([k, v]) => (
            <li key={k}>
              <span className="pg-fact-label">{REVIEW_CRITERIA_DEFS.find(d => d.key === k)?.label || k}</span>
              <span className="pg-fact-value mono">{formatRatingShort(v, scale)}</span>
            </li>
          ))}
        </ul>
      )}
      {tags.length > 0 && <Chips items={tags} />}
      {notes && <p className="pg-text">{notes}</p>}
    </Sec>
  );
};

const Facts: React.FC<{ items: Array<[string, string]> }> = ({ items }) => {
  const shown = items.filter(([, v]) => v);
  return shown.length ? (
    <ul className="pg-facts">
      {shown.map(([k, v]) => (
        <li key={k}>
          <span className="pg-fact-label">{k}</span>
          <span className="pg-fact-value">{v}</span>
        </li>
      ))}
    </ul>
  ) : null;
};

const yearSpan = (a: number | null, b: number | null) => (a && b ? (a === b ? String(a) : `${a}–${b}`) : '');

/** Plays per song from the log, for the rows on this page. */
function usePlays(plays: Track[]) {
  return useMemo(() => playCounts(plays), [plays]);
}

const trackSub = (t: Track, scale: RateScale, count: number) =>
  [count ? plural(count, 'play') : '', isRated(t.rating) ? formatRatingShort(t.rating, scale) : '', t.is_pick ? 'Standout' : ''].filter(Boolean).join(' · ');

/** Your favourite tracks here: most played, then best rated, Standouts first among equals. */
function favouriteTracks(tracks: Track[], counts: Map<string, number>, limit = 5): Array<{ track: Track; plays: number }> {
  return tracks
    .map(track => ({ track, plays: counts.get(songKey(track)) || 0 }))
    .filter(x => x.plays > 0 || isRated(x.track.rating) || x.track.is_pick)
    .sort(
      (a, b) =>
        b.plays - a.plays ||
        (b.track.rating ?? -1) - (a.track.rating ?? -1) ||
        Number(Boolean(b.track.is_pick)) - Number(Boolean(a.track.is_pick))
    )
    .slice(0, limit);
}

/** A safe outbound link, or nothing. */
const safeUrl = (url?: string): string | undefined => {
  if (!url) return undefined;
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined;
  } catch {
    return undefined;
  }
};

const fmtFans = (n?: number) =>
  !n ? '' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K` : fmtNum(n);

/** Names you can click through to (members, related artists): one line, comma separated. */
const NameList: React.FC<{ names: Array<string | ArtistMemberRelation>; onOpen?: (name: string) => void; limit?: number }> = ({ names, onOpen, limit = 8 }) => {
  const [all, setAll] = useState(false);
  const list = names.map(n => (typeof n === 'string' ? { name: n } : n)).filter(n => n.name);
  const shown = all ? list : list.slice(0, limit);
  return (
    <p className="pg-names">
      {shown.map((m, i) => (
        <React.Fragment key={`${m.name}:${i}`}>
          {i > 0 && ', '}
          {onOpen ? (
            <button type="button" className="pg-name-link" onClick={() => onOpen(m.name)} title={'role' in m && m.role ? `${m.name} · ${m.role}` : m.name}>
              {m.name}
            </button>
          ) : (
            m.name
          )}
          {'years' in m && m.years ? <span className="pg-name-sub"> {m.years}</span> : null}
        </React.Fragment>
      ))}
      {list.length > limit && (
        <button type="button" className="pg-name-more" onClick={() => setAll(v => !v)}>
          {all ? 'Less' : `+${list.length - limit} more`}
        </button>
      )}
    </p>
  );
};

/** The artist's profile, from Yama's catalogue: bio, facts, genres, people and links. Formerly the
 *  collapsible "Artist Info" panel under the header; it lives in the Overview rail now. */
const ArtistAbout: React.FC<{ profile: ArtistProfileData | null | undefined; loading?: boolean; onOpenArtist?: (name: string) => void }> = ({
  profile,
  loading,
  onOpenArtist,
}) => {
  const [bioOpen, setBioOpen] = useState(false);
  if (loading && !profile) {
    return (
      <Sec title="About">
        <Empty>Loading…</Empty>
      </Sec>
    );
  }
  if (!profile) return null;
  const bio = (profile.bio || profile.description || '').trim();
  const longBio = bio.length > 320;
  const years =
    profile.yearsActive || (profile.formed ? `${profile.formed}${profile.disbanded ? `–${profile.disbanded}` : '–'}` : '');
  const facts: Array<[string, string]> = [
    ['Type', [profile.artistType, profile.disambiguation].filter(Boolean).join(' · ')],
    ['From', profile.origin || profile.country || ''],
    ['Active', years],
    ['Real name', profile.realName || ''],
    ['Also as', (profile.aliases || []).slice(0, 4).join(', ')],
    ['Labels', (profile.labels || []).slice(0, 4).join(', ')],
    ['Plays', (profile.instruments || []).slice(0, 4).join(', ')],
    ['Fans', fmtFans(profile.fanCount)],
  ];
  const genres = [...new Set([...(profile.genres || []), ...(profile.styles || [])])].slice(0, 8);
  const links: Array<{ label: string; url: string }> = [];
  const seen = new Set<string>();
  const addLink = (label: string, url?: string) => {
    const safe = safeUrl(url);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      links.push({ label, url: safe });
    }
  };
  addLink('Wikipedia', profile.wikipediaUrl);
  addLink('MusicBrainz', profile.musicbrainzUrl);
  addLink('Discogs', profile.discogsUrl);
  addLink('RYM', profile.rymUrl);
  addLink('Deezer', profile.deezerUrl);
  for (const l of profile.socials || []) addLink(l.label, l.url);
  const hasAnything =
    bio || facts.some(([, v]) => v) || genres.length || profile.members?.length || profile.memberOf?.length || profile.relatedArtists?.length || profile.influences?.length || links.length;
  if (!hasAnything) return null;

  return (
    <>
      {(bio || facts.some(([, v]) => v) || genres.length > 0) && (
        <Sec title="About">
          {bio && (
            <p className={`pg-text pg-bio${longBio && !bioOpen ? ' is-clamped' : ''}`}>{bio}</p>
          )}
          {longBio && (
            <button type="button" className="pg-name-more" onClick={() => setBioOpen(v => !v)}>
              {bioOpen ? 'Less' : 'More'}
            </button>
          )}
          <Facts items={facts} />
          <Chips items={genres} />
        </Sec>
      )}
      {(profile.members?.length || profile.memberOf?.length) ? (
        <Sec title="People">
          {profile.members?.length ? (
            <>
              <span className="pg-mini-label">Members</span>
              <NameList names={profile.members} onOpen={onOpenArtist} />
            </>
          ) : null}
          {profile.memberOf?.length ? (
            <>
              <span className="pg-mini-label">Member of</span>
              <NameList names={profile.memberOf} onOpen={onOpenArtist} />
            </>
          ) : null}
        </Sec>
      ) : null}
      {(profile.relatedArtists?.length || profile.influences?.length) ? (
        <Sec title="Related">
          {profile.relatedArtists?.length ? <NameList names={profile.relatedArtists} onOpen={onOpenArtist} /> : null}
          {profile.influences?.length ? (
            <>
              <span className="pg-mini-label">Influences</span>
              <NameList names={profile.influences} onOpen={onOpenArtist} />
            </>
          ) : null}
        </Sec>
      ) : null}
      {links.length > 0 && (
        <Sec title="Links">
          <ul className="pg-links">
            {links.map(l => (
              <li key={l.url}>
                <a href={l.url} target="_blank" rel="noopener noreferrer" className="pg-link">
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        </Sec>
      )}
    </>
  );
};

const ArtistOverview: React.FC<PageOverviewProps> = props => {
  const { node, plays, scale, signedIn, onOpenTrack, onEdit, artistProfile, artistProfileLoading, onOpenArtist, onOpenNode } = props;
  const tracks = useMemo(() => flattenTracks(node), [node]);
  const s = useMemo(() => summarizeTracks(tracks), [tracks]);
  const counts = usePlays(plays);
  const key = primaryArtistKey(node.name);
  const artistPlays = useMemo(() => plays.filter(p => primaryArtistKey(p.a) === key), [plays, key]);
  const autoFavs = useMemo(() => favouriteTracks(tracks, counts), [tracks, counts]);
  // Your own top tracks, when you picked them (library pages only)
  const editable = Boolean(onEdit);
  const { picks, setList, error } = usePagePicks(signedIn);
  const chosenTracks = editable ? picks[node.id]?.tracks || [] : [];
  const trackByKey = useMemo(() => new Map(tracks.map(track => [String(track.id), { track, plays: counts.get(songKey(track)) || 0 }])), [tracks, counts]);
  const { items: favs, picked: favsPicked } = resolvePicks(chosenTracks, trackByKey, autoFavs);
  const trackOptions = useMemo<PickOption[]>(
    () => tracks.map(t => ({ key: String(t.id), title: t.t, sub: t.al, cover: t.cover_url || null, type: 'track' as const })),
    [tracks]
  );
  const releases = node.children.filter(c => c.type === 'Album');
  const standouts = tracks.filter(t => t.is_pick);
  const decades = useMemo(() => decadeSpread(tracks), [tracks]);
  const discover = node.id.startsWith('discover:');

  return (
    <div className="pg">
      <aside className="pg-rail">
        {!discover && <YourTake node={node} scale={scale} />}
        <ArtistAbout profile={artistProfile} loading={artistProfileLoading} onOpenArtist={onOpenArtist} />
        <Sec title="In your library">
          <Facts
            items={[
              ['Years', yearSpan(s.firstYear, s.lastYear)],
              ['Releases', releases.length ? fmtNum(releases.length) : ''],
              ['Length', s.seconds ? fmtTime(s.seconds) : ''],
            ]}
          />
          <Chips items={s.formats.slice(0, 4).map(f => f[0])} />
          <Decades data={decades} />
        </Sec>
      </aside>
      <div className="pg-main">
        <Stats
          items={[
            { label: 'Tracks', value: fmtNum(s.tracks) },
            { label: 'Releases', value: fmtNum(releases.length) },
            ...(s.tracks ? [{ label: 'Rated', value: `${s.rated}/${s.tracks}` }] : []),
            ...(s.avg !== null ? [{ label: 'Average', value: formatRatingShort(s.avg, scale) }] : []),
            ...(s.standouts ? [{ label: 'Standouts', value: fmtNum(s.standouts) }] : []),
            ...(artistPlays.length ? [{ label: 'Plays', value: fmtNum(artistPlays.length) }] : []),
          ]}
        />
        {(favs.length > 0 || (editable && tracks.length > 0)) && (
          <PickSec
            title="Your top tracks"
            label="Top tracks"
            editable={editable}
            picked={favsPicked}
            chosen={chosenTracks}
            autoKeys={autoFavs.map(f => String(f.track.id))}
            options={trackOptions}
            error={error}
            onChange={keys => setList(node.id, 'tracks', keys)}
          >
            {favs.length === 0 && <Empty>Play or rate a few to fill this, or pick your own.</Empty>}
            <Rows>
              {favs.map((f, i) => (
                <Row
                  key={f.track.id}
                  rank={i + 1}
                  cover={f.track.cover_url || ''}
                  seed={f.track.al}
                  title={f.track.t}
                  sub={f.track.al}
                  end={trackSub(f.track, scale, f.plays)}
                  onClick={() => onOpenTrack(f.track)}
                />
              ))}
            </Rows>
          </PickSec>
        )}
        <Suspense fallback={null}>
          <ArtistShows key={node.id} name={node.name} />
        </Suspense>
        <SocialBlock {...props} recentTitle="Lately by this artist, from people you follow" />
        {releases.length > 0 && (
          <Sec title="Releases">
            <Shelf>
              {releases.map(r => {
                const year = r.tracks[0]?.y || (r as LibraryNode & { year?: number }).year || 0;
                return <Tile key={r.id} cover={r.cover_url || r.tracks[0]?.cover_url || ''} title={r.name} sub={year ? String(year) : undefined} onClick={() => onOpenNode(r)} />;
              })}
            </Shelf>
          </Sec>
        )}
        {standouts.length > 0 && (
          <Sec title="Standouts">
            <Rows>
              {standouts.slice(0, 8).map(t => (
                <Row key={t.id} cover={t.cover_url || ''} seed={t.al} title={t.t} sub={t.al} end={isRated(t.rating) ? formatRatingShort(t.rating, scale) : undefined} onClick={() => onOpenTrack(t)} />
              ))}
            </Rows>
          </Sec>
        )}
        {!tracks.length && !releases.length && <Empty>Nothing here yet.</Empty>}
      </div>
    </div>
  );
};

const AlbumOverview: React.FC<PageOverviewProps> = props => {
  const { node, tree, plays, scale, onOpenNode, onOpenTrack, social } = props;
  const tracks = useMemo(() => flattenTracks(node), [node]);
  const s = useMemo(() => summarizeTracks(tracks), [tracks]);
  const counts = usePlays(plays);
  const first = tracks[0];
  const artist = useMemo(() => {
    const parent = node.parent_id ? getAllNodes(tree).find(n => n.id === node.parent_id) : null;
    return parent?.type === 'Artist' ? parent.name : topBy(tracks, 'artist', 1)[0]?.name || '';
  }, [node.parent_id, tree, tracks]);
  const albumPlays = tracks.reduce((n, t) => n + (counts.get(songKey(t)) || 0), 0);
  const standouts = tracks.filter(t => t.is_pick);
  const anyRated = tracks.some(t => isRated(t.rating));
  const more = useMemo(() => {
    const key = primaryArtistKey(artist);
    if (!key) return [];
    return getAllNodes(tree)
      .filter(n => n.type === 'Album' && n.id !== node.id && n.tracks.length > 0 && primaryArtistKey(topBy(n.tracks, 'artist', 1)[0]?.name) === key)
      .slice(0, 12);
  }, [tree, artist, node.id]);

  return (
    <div className="pg">
      <aside className="pg-rail">
        {!node.id.startsWith('discover:') && <YourTake node={node} scale={scale} />}
        <Sec title="Details">
          <Facts
            items={[
              ['Artist', artist],
              ['Year', yearSpan(s.firstYear, s.lastYear)],
              ['Format', s.formats[0]?.[0] || ''],
              ['Catalog', first?.c && first.c !== '—' ? first.c : ''],
              ['Length', s.seconds ? fmtTime(s.seconds) : ''],
            ]}
          />
        </Sec>
      </aside>
      <div className="pg-main">
        <Stats
          items={[
            { label: 'Tracks', value: fmtNum(s.tracks) },
            ...(s.seconds ? [{ label: 'Length', value: fmtTime(s.seconds) }] : []),
            ...(s.tracks ? [{ label: 'Rated', value: `${s.rated}/${s.tracks}` }] : []),
            ...(s.avg !== null ? [{ label: 'Average', value: formatRatingShort(s.avg, scale) }] : []),
            ...(s.standouts ? [{ label: 'Standouts', value: fmtNum(s.standouts) }] : []),
            ...(albumPlays ? [{ label: 'Plays', value: fmtNum(albumPlays) }] : []),
          ]}
        />
        {tracks.length > 0 && (
          <Sec title={anyRated ? 'Track by track' : 'Tracks'}>
            <ol className="pg-tbt">
              {tracks.map((t, i) => {
                const r = isRated(t.rating) ? t.rating : null;
                const n = counts.get(songKey(t)) || 0;
                return (
                  <li key={t.id}>
                    <button type="button" className="pg-tbt-row" onClick={() => onOpenTrack(t)} title={t.t}>
                      <span className="pg-rank">{i + 1}</span>
                      <span className="pg-tbt-title">
                        {t.t}
                        {t.is_pick && <Flame size={11} className="pg-flame" fill="currentColor" aria-label="Standout" />}
                        <StandoutCount fact={social?.standouts[String(t.id)]} />
                      </span>
                      <span className="pg-tbt-meter" aria-hidden="true">
                        {r !== null && <span style={{ width: `${Math.max(3, r)}%` }} />}
                      </span>
                      <span className="pg-tbt-value mono">{r !== null ? formatRatingShort(r, scale) : n ? plural(n, 'play') : '—'}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </Sec>
        )}
        {standouts.length > 0 && (
          <Sec title="Standouts">
            <Chips items={standouts.map(t => t.t)} />
          </Sec>
        )}
        <SocialBlock {...props} />
        {more.length > 0 && (
          <Sec title={`More by ${artist}`}>
            <Shelf>
              {more.map(a => (
                <Tile key={a.id} cover={a.cover_url || a.tracks[0]?.cover_url || ''} title={a.name} sub={a.tracks[0]?.y ? String(a.tracks[0].y) : undefined} onClick={() => onOpenNode(a)} />
              ))}
            </Shelf>
          </Sec>
        )}
      </div>
    </div>
  );
};

/** Pictures for artists without one: an artist page in the library, then the shared artwork lookup. */
function useArtistCovers(entries: TopEntry[], tree: LibraryNode[], signedIn: boolean): (e: TopEntry) => string {
  const pages = useMemo(() => {
    const map = new Map<string, string>();
    for (const n of getAllNodes(tree)) if (n.type === 'Artist' && n.cover_url) map.set(primaryArtistKey(n.name), n.cover_url);
    return map;
  }, [tree]);
  const needs = useMemo<ArtNeed[]>(() => entries.filter(e => !pages.get(e.key)).map(e => ({ kind: 'artist', artist: e.name })), [entries, pages]);
  const healed = useHealedArt(needs, signedIn && needs.length > 0);
  return e => pages.get(e.key) || healed.get(artNeedKey({ kind: 'artist', artist: e.name })) || '';
}

const CrateOverview: React.FC<PageOverviewProps> = props => {
  const { node, tree, scale, signedIn, onOpenNode, onEdit } = props;
  const tracks = useMemo(() => flattenTracks(node), [node]);
  const s = useMemo(() => summarizeTracks(tracks), [tracks]);
  // Every artist and album here, most tracks first: the automatic top 5, and what you can pick from
  const allArtists = useMemo(() => topBy(tracks, 'artist', Number.MAX_SAFE_INTEGER), [tracks]);
  const allAlbums = useMemo(() => topBy(tracks, 'album', Number.MAX_SAFE_INTEGER), [tracks]);
  const editable = Boolean(onEdit);
  const { picks, setList, error } = usePagePicks(signedIn);
  const chosenArtists = editable ? picks[node.id]?.artists || [] : [];
  const chosenAlbums = editable ? picks[node.id]?.albums || [] : [];
  const artistByKey = useMemo(() => new Map(allArtists.map(a => [a.key, a])), [allArtists]);
  const albumByKey = useMemo(() => new Map(allAlbums.map(a => [a.key, a])), [allAlbums]);
  const { items: artists, picked: artistsPicked } = resolvePicks(chosenArtists, artistByKey, allArtists.slice(0, 5));
  const { items: albums, picked: albumsPicked } = resolvePicks(chosenAlbums, albumByKey, allAlbums.slice(0, 5));
  const artistOptions = useMemo<PickOption[]>(
    () => allArtists.map(a => ({ key: a.key, title: a.name, sub: plural(a.count, 'track'), cover: a.cover || null, type: 'artist' as const })),
    [allArtists]
  );
  const albumOptions = useMemo<PickOption[]>(
    () => allAlbums.map(a => ({ key: a.key, title: a.name, sub: a.artist, cover: a.cover || null, type: 'album' as const })),
    [allAlbums]
  );
  const added = useMemo(() => recentlyAdded(tracks, 12), [tracks]);
  const decades = useMemo(() => decadeSpread(tracks), [tracks]);
  const coverFor = useArtistCovers(artists, tree, signedIn);
  const subs = node.children;
  const ratedPct = s.tracks ? Math.round((s.rated / s.tracks) * 100) : 0;
  const artistNode = (name: string) => getAllNodes(tree).find(n => n.type === 'Artist' && primaryArtistKey(n.name) === primaryArtistKey(name));

  return (
    <div className="pg">
      <aside className="pg-rail">
        <Sec title="About" action={onEdit ? { label: 'Edit', onClick: onEdit } : undefined}>
          <ul className="pg-facts is-icons">
            <li>
              <Layers size={13} />
              <span>{node.type}</span>
            </li>
            {node.created_at && (
              <li>
                <CalendarDays size={13} />
                <span>Made {fmtDate(node.created_at)}</span>
              </li>
            )}
            {subs.length > 0 && (
              <li>
                <Disc3 size={13} />
                <span>{plural(subs.length, 'sub-crate')}</span>
              </li>
            )}
            {node.category && (
              <li>
                <Tag size={13} />
                <span>{node.category}</span>
              </li>
            )}
          </ul>
          {node.review_notes?.trim() && <p className="pg-text">{node.review_notes.trim()}</p>}
        </Sec>
        {(s.formats.length > 0 || decades.length > 1) && (
          <Sec title="Sound">
            <Chips items={[yearSpan(s.firstYear, s.lastYear), ...s.formats.slice(0, 3).map(f => f[0])].filter(Boolean)} />
            <Decades data={decades} />
          </Sec>
        )}
      </aside>
      <div className="pg-main">
        <Stats
          items={[
            { label: 'Tracks', value: fmtNum(s.tracks) },
            { label: 'Albums', value: fmtNum(s.albums) },
            { label: 'Artists', value: fmtNum(s.artists) },
            ...(s.tracks ? [{ label: 'Rated', value: `${ratedPct}%` }] : []),
            ...(s.avg !== null ? [{ label: 'Average', value: formatRatingShort(s.avg, scale) }] : []),
            ...(s.seconds ? [{ label: 'Length', value: fmtTime(s.seconds) }] : []),
          ]}
        />
        {(artists.length > 0 || albums.length > 0) && (
          <div className="pg-pair">
            {artists.length > 0 && (
              <PickSec
                title="Top artists"
                label="Top artists"
                editable={editable}
                picked={artistsPicked}
                chosen={chosenArtists}
                autoKeys={allArtists.slice(0, 5).map(a => a.key)}
                options={artistOptions}
                error={error}
                onChange={keys => setList(node.id, 'artists', keys)}
              >
                <Rows>
                  {artists.map((a, i) => {
                    const page = artistNode(a.name);
                    return (
                      <Row
                        key={a.key}
                        rank={i + 1}
                        cover={coverFor(a)}
                        coverType="artist"
                        seed={a.name}
                        title={a.name}
                        end={plural(a.count, 'track')}
                        onClick={page ? () => onOpenNode(page) : undefined}
                      />
                    );
                  })}
                </Rows>
              </PickSec>
            )}
            {albums.length > 0 && (
              <PickSec
                title="Top albums"
                label="Top albums"
                editable={editable}
                picked={albumsPicked}
                chosen={chosenAlbums}
                autoKeys={allAlbums.slice(0, 5).map(a => a.key)}
                options={albumOptions}
                error={error}
                onChange={keys => setList(node.id, 'albums', keys)}
              >
                <Rows>
                  {albums.map((a, i) => (
                    <Row key={a.key} rank={i + 1} cover={a.cover} seed={a.name} title={a.name} sub={a.artist} end={plural(a.count, 'track')} />
                  ))}
                </Rows>
              </PickSec>
            )}
          </div>
        )}
        <SocialBlock {...props} recentTitle="Lately in this crate's music, from people you follow" />
        {added.length > 0 && (
          <Sec title="Recently added">
            <Shelf>
              {added.map(a => (
                <Tile key={a.key} cover={a.cover} title={a.name} sub={a.artist} />
              ))}
            </Shelf>
          </Sec>
        )}
        {subs.length > 0 && (
          <Sec title="Inside">
            <Shelf>
              {subs.map(c => (
                <Tile
                  key={c.id}
                  wide
                  cover={c.cover_url || flattenTracks(c)[0]?.cover_url || ''}
                  type={c.type === 'Artist' ? 'artist' : c.type === 'Album' ? 'album' : 'folder'}
                  title={c.name}
                  sub={plural(flattenTracks(c).length, 'track')}
                  onClick={() => onOpenNode(c)}
                />
              ))}
            </Shelf>
          </Sec>
        )}
        {!tracks.length && !subs.length && <Empty>This crate is empty.</Empty>}
      </div>
    </div>
  );
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOURS = Array.from({ length: 24 }, (_, h) => (h === 0 ? '12a' : h < 12 ? `${h}a` : h === 12 ? '12p' : `${h - 12}p`));

const ListeningOverview: React.FC<PageOverviewProps> = props => {
  const { node, tree, signedIn } = props;
  const stats = useMemo(() => listeningStats(node.tracks), [node.tracks]);
  const [range, setRange] = useState<'week' | 'month'>('week');
  const win = stats[range];
  const coverFor = useArtistCovers(win.artists, tree, signedIn);
  const peakHour = stats.byHour.indexOf(Math.max(...stats.byHour));
  const peakDay = stats.byWeekday.indexOf(Math.max(...stats.byWeekday));

  if (!stats.plays) return <Empty>No plays yet. Play something on Deezer and it shows up here.</Empty>;

  return (
    <div className="pg">
      <aside className="pg-rail">
        <Sec title="Streak">
          <div className="pg-take">
            <span className="pg-take-score">
              <Flame size={13} fill="currentColor" />
              {plural(stats.streak.current, 'day')}
            </span>
            <span className="pg-take-date">best {plural(stats.streak.longest, 'day')}</span>
          </div>
        </Sec>
        {stats.timed > 0 && (
          <Sec title="By day">
            <Bars values={stats.byWeekday} labels={WEEKDAYS} title={i => `${WEEKDAYS[i]}: ${plural(stats.byWeekday[i] || 0, 'play')}`} />
            <p className="pg-note">Most on {WEEKDAYS[peakDay]}s, around {HOURS[peakHour]}.</p>
          </Sec>
        )}
      </aside>
      <div className="pg-main">
        <Stats
          items={[
            { label: 'Plays', value: fmtNum(stats.plays) },
            { label: 'This week', value: fmtNum(stats.week.plays) },
            { label: 'This month', value: fmtNum(stats.month.plays) },
            { label: 'Active days', value: fmtNum(stats.activeDays) },
            ...(stats.seconds ? [{ label: 'Listened', value: fmtTime(stats.seconds) }] : []),
          ]}
        />
        <SocialBlock {...props} recentTitle="Lately from people you follow" />
        {stats.timed > 0 && (
          <Sec title="By hour">
            <Bars values={stats.byHour} labels={HOURS} every={3} title={i => `${HOURS[i]}: ${plural(stats.byHour[i] || 0, 'play')}`} />
          </Sec>
        )}
        <div className="pg-seg" role="tablist" aria-label="Period">
          {(['week', 'month'] as const).map(r => (
            <button key={r} type="button" role="tab" aria-selected={range === r} className={range === r ? 'is-on' : ''} onClick={() => setRange(r)}>
              {r === 'week' ? 'This week' : 'This month'}
            </button>
          ))}
        </div>
        {win.plays === 0 ? (
          <Empty>No plays {range === 'week' ? 'in the last 7 days' : 'in the last 30 days'}.</Empty>
        ) : (
          <>
            <Sec title="Top artists">
              <Rows>
                {win.artists.map((a, i) => (
                  <Row key={a.key} rank={i + 1} cover={coverFor(a)} coverType="artist" seed={a.name} title={a.name} end={plural(a.count, 'play')} />
                ))}
              </Rows>
            </Sec>
            {win.albums.length > 0 && (
              <Sec title="Top albums">
                <Shelf>
                  {win.albums.map(a => (
                    <Tile key={a.key} cover={a.cover} title={a.name} sub={`${a.artist} · ${plural(a.count, 'play')}`} />
                  ))}
                </Shelf>
              </Sec>
            )}
          </>
        )}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ discography

const DISCOG_STORE = 'yama_discog_v1';
const DISCOG_DAYS = 7;
type FullDiscog = Array<Omit<Release, 'owned'>>;
const discogCache = new Map<string, { at: number; releases: FullDiscog }>();
try {
  const raw = JSON.parse(localStorage.getItem(DISCOG_STORE) || '{}') as Record<string, { at: number; releases: FullDiscog }>;
  for (const [k, v] of Object.entries(raw)) if (v && Array.isArray(v.releases) && Date.now() - v.at < DISCOG_DAYS * 86_400_000) discogCache.set(k, v);
} catch {}
const saveDiscog = () => {
  try {
    localStorage.setItem(DISCOG_STORE, JSON.stringify(Object.fromEntries([...discogCache.entries()].slice(-40))));
  } catch {}
};

/** Every release of an artist in Yama's catalogue, found by name (two server requests, never online), cached for a week. */
async function fetchFullDiscography(name: string): Promise<FullDiscog | null> {
  const key = primaryArtistKey(name);
  const hit = discogCache.get(key);
  if (hit) return hit.releases;
  const results = await searchCatalog(name);
  const match = results.artists.find(a => primaryArtistKey(a.name) === key) || results.artists[0];
  if (!match) return null;
  const details = await fetchCatalogArtistDetails(match.id);
  if (!details) return null;
  const releases: FullDiscog = (details.albums || []).map(a => ({
    key: releaseKey(a.title),
    title: a.title,
    year: a.year || 0,
    cover: a.thumb || '',
    kind: releaseKind(a.title, a.format, a.track_count),
    deezerId: a.id,
    trackCount: a.track_count || 0,
  }));
  discogCache.set(key, { at: Date.now(), releases });
  saveDiscog();
  return releases;
}

const discoverStub = (r: Release): LibraryNode => ({
  id: `discover:album:${r.deezerId}`,
  parent_id: null,
  type: 'Album',
  name: r.title,
  sort_order: 0,
  cover_url: r.cover,
  children: [],
  tracks: [],
});

const DiscographyTab: React.FC<PageOverviewProps> = ({ node, tree, onOpenNode, onOpenTrack }) => {
  const discover = node.id.startsWith('discover:');
  const key = primaryArtistKey(node.name);
  // What you own: albums under this artist, and albums elsewhere in the library credited to them
  // Each owned album's art request, made the same way its own page header makes it, so a cover found
  // there (kept by the art job and this browser) shows here at once
  const healFor = useRef(new Map<string, ArtNeed | null>());
  const owned = useMemo<Release[]>(() => {
    const list: Release[] = [];
    healFor.current = new Map();
    const add = (n: LibraryNode) => {
      healFor.current.set(n.id, nodeArtNeed(n, n.parent_id === node.id ? node.name : ''));
      const t = n.tracks[0];
      list.push({
        key: releaseKey(n.name),
        title: n.name,
        year: t?.y || 0,
        // The album's own picture, else any of its tracks' (the first often has none)
        cover: n.cover_url || n.tracks.find(x => x.cover_url)?.cover_url || '',
        // Not by track count: you may own only part of a release
        kind: releaseKind(n.name, t?.f, null),
        owned: true,
        nodeId: n.id,
        trackCount: n.tracks.length,
      });
    };
    // The same set the Tracks tab lists (services/pageStats artistReleases). A Discover page's own albums
    // come from the catalogue (below); only what you own elsewhere in the library is added to them.
    const rel = artistReleases(discover ? { ...node, children: [], tracks: [] } : node, tree);
    if (!discover) rel.albums.forEach(add);
    rel.elsewhere.forEach(add);
    // Tracks filed loose under the artist, grouped by the release they say they're from
    if (!discover) {
      const byRelease = new Map<string, Track[]>();
      for (const t of rel.loose) {
        const title = (t.al || '').trim() || t.t;
        const list2 = byRelease.get(title) || [];
        list2.push(t);
        byRelease.set(title, list2);
      }
      for (const [title, tracks] of byRelease) {
        const t = tracks[0]!;
        list.push({
          key: releaseKey(title),
          title,
          year: t.y || 0,
          cover: tracks.find(x => x.cover_url)?.cover_url || '',
          kind: releaseKind(title, t.f, tracks.length),
          owned: true,
          trackId: t.id,
          trackCount: tracks.length,
        });
      }
    }
    return list;
  }, [node, tree, discover]);

  // A Discover artist page already holds the whole discography: no lookup
  const fromPage = useMemo<FullDiscog | null>(
    () =>
      discover
        ? node.children
            .filter(c => c.type === 'Album')
            .map(c => {
              const extra = c as LibraryNode & { year?: number; format?: string; trackCount?: number };
              const id = Number(c.id.replace('discover:album:', ''));
              return {
                key: releaseKey(c.name),
                title: c.name,
                year: extra.year || c.tracks[0]?.y || 0,
                cover: c.cover_url || '',
                kind: releaseKind(c.name, extra.format, extra.trackCount ?? c.tracks.length),
                ...(Number.isFinite(id) ? { deezerId: id } : {}),
                trackCount: extra.trackCount ?? c.tracks.length,
              };
            })
        : null,
    [discover, node.children]
  );
  const [full, setFull] = useState<FullDiscog | null>(() => (discover ? null : discogCache.get(key)?.releases || null));
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const fullList = fromPage || full;
  const merged = useMemo(() => mergeDiscography(owned, fullList), [owned, fullList]);
  const groups = useMemo(() => groupDiscography(merged), [merged]);
  const ownedCount = merged.filter(r => r.owned).length;

  const loadFull = async () => {
    setState('loading');
    try {
      const res = await fetchFullDiscography(node.name);
      if (!res) {
        setState('error');
        return;
      }
      setFull(res);
      setState('idle');
    } catch {
      setState('error');
    }
  };

  const open = (r: Release) => {
    if (r.trackId !== undefined) {
      const t = flattenTracks(node).find(x => x.id === r.trackId);
      if (t) return onOpenTrack(t);
    }
    if (r.nodeId) {
      const n = getAllNodes(tree).find(x => x.id === r.nodeId);
      if (n) return onOpenNode(n);
    }
    if (r.deezerId) {
      const child = discover ? node.children.find(c => c.id === `discover:album:${r.deezerId}`) : null;
      onOpenNode(child || discoverStub(r));
    }
  };

  return (
    <div className="pg is-single">
      <div className="pg-main">
        <div className="pg-discog-head">
          <span className="pg-note">
            {fullList ? `You have ${ownedCount} of ${merged.length} releases` : `${plural(ownedCount, 'release')} in your library`}
          </span>
          {!fullList && (
            <button type="button" className="pg-btn" onClick={loadFull} disabled={state === 'loading'}>
              {state === 'loading' ? 'Looking up…' : 'Show full discography'}
            </button>
          )}
          {state === 'error' && <span className="pg-note is-err">Not in the catalogue yet.</span>}
        </div>
        {groups.length === 0 && <Empty>No releases in your library yet.</Empty>}
        {groups.map(g => (
          <Sec key={g.kind} title={`${g.kind === 'Compilation' ? 'Compilations' : `${g.kind}s`} · ${g.releases.length}`}>
            <Shelf>
              {g.releases.map((r, i) => (
                <Tile
                  // The index keeps two listings of one release apart
                  key={`${r.key}:${r.nodeId || r.deezerId || ''}:${i}`}
                  cover={r.cover}
                  title={r.title}
                  sub={[r.year ? String(r.year) : '', fullList ? (r.owned ? 'Owned' : '') : ''].filter(Boolean).join(' · ') || undefined}
                  dim={Boolean(fullList) && !r.owned}
                  onClick={r.nodeId || r.deezerId || r.trackId !== undefined ? () => open(r) : undefined}
                  // A missing or broken cover is looked up by the art job, as elsewhere in the app
                  heal={r.nodeId ? healFor.current.get(r.nodeId) ?? null : null}
                />
              ))}
            </Shelf>
          </Sec>
        ))}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ following

const openProfile = (username: string) => window.dispatchEvent(new CustomEvent('yama:open-profile', { detail: username }));

/** "rated 3 albums · 5 tracks · avg 4.1★": what someone rated by an artist, in one line. */
export const worksLine = (w: NonNullable<FriendRating['works']>, format: (n: number) => string): string =>
  [
    w.albums || w.tracks ? `rated ${[w.albums ? plural(w.albums, 'album') : '', w.tracks ? plural(w.tracks, 'track') : ''].filter(Boolean).join(' · ')}` : '',
    w.standouts ? plural(w.standouts, 'Standout') : '',
    w.avg !== null ? `avg ${format(w.avg)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

const FollowingTab: React.FC<PageOverviewProps> = ({ friendsQuery, scale, signedIn, social }) => {
  // The page summary (with reactions) when the page has one; else ask for the ratings alone
  const fallback = useFriendRatings(friendsQuery, signedIn && !social?.ratings && Boolean(friendsQuery?.name));
  const data = social?.ratings ?? fallback;
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (u: string) =>
    setOpen(prev => {
      const next = new Set(prev);
      if (next.has(u)) next.delete(u);
      else next.add(u);
      return next;
    });
  if (!signedIn) return <Empty>Sign in to see what people you follow think of this.</Empty>;
  if (!data) return <Empty>Loading…</Empty>;
  if (data.count === 0) return <Empty>No one you follow has rated this yet.</Empty>;
  const rated = data.people.filter(p => p.rating !== null).length;
  const picks = data.people.filter(p => p.isPick || p.standouts > 0).length;
  return (
    <div className="pg is-single">
      <div className="pg-main">
        <Stats
          items={[
            ...(data.avg !== null ? [{ label: 'Average', value: formatRatingShort(data.avg, scale) }] : []),
            { label: 'Rated', value: fmtNum(rated) },
            ...(picks ? [{ label: 'Standouts', value: fmtNum(picks) }] : []),
          ]}
        />
        <Sec title="People you follow">
          <Rows>
            {data.people.map(p => {
              const w = p.works;
              const expanded = open.has(p.username);
              return (
                <React.Fragment key={p.username}>
                  <Row
                    cover={p.avatarUrl || ''}
                    coverType="artist"
                    seed={p.username}
                    title={p.displayName || `@${p.username}`}
                    sub={
                      w
                        ? [`@${p.username}`, worksLine(w, n => formatRatingShort(n, scale))].filter(Boolean).join(' · ')
                        : [`@${p.username}`, p.isPick ? 'Standout' : p.standouts ? plural(p.standouts, 'Standout') : '', fmtDate(p.ratedAt)].filter(Boolean).join(' · ')
                    }
                    end={
                      p.rating !== null ? (
                        <span className="pg-score">
                          {formatRatingShort(p.rating, scale)}
                          {p.fromTracks && <span title={w ? 'Average of what they rated by this artist' : 'Average of their track ratings'}>~</span>}
                        </span>
                      ) : (
                        '—'
                      )
                    }
                    onClick={() => openProfile(p.username)}
                  />
                  {p.target && (
                    <li className="pg-react">
                      <ReactionBar owner={p.username} target={p.target} summary={p.reactions} />
                    </li>
                  )}
                  {w && w.items.length > 0 && (
                    <li className="pg-works">
                      <button type="button" className="pg-works-toggle" aria-expanded={expanded} onClick={() => toggle(p.username)}>
                        {expanded ? 'Hide' : 'Show'} what they rated
                      </button>
                      {expanded && (
                        <ul className="pg-works-list">
                          {w.items.map((it, i) => (
                            <li key={`${it.kind}:${it.name}:${i}`} className="pg-works-row">
                              <span className="pg-works-kind">{it.kind === 'album' ? 'Album' : 'Track'}</span>
                              <span className="pg-works-name">
                                {it.name}
                                {it.kind === 'track' && it.album ? <span className="pg-works-sub"> · {it.album}</span> : null}
                              </span>
                              {it.isPick && <span className="pg-works-pick">Standout</span>}
                              <span className="pg-works-score">{it.rating !== null ? formatRatingShort(it.rating, scale) : '—'}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  )}
                </React.Fragment>
              );
            })}
          </Rows>
        </Sec>
      </div>
    </div>
  );
};

