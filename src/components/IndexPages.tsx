import React, { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowUpRight, Inbox as InboxIcon, Award, Bell, ChevronRight, Library, Newspaper, Settings, ShieldCheck, Sparkles, Star, Ticket, Users } from 'lucide-react';
import type { LibraryNode, RateScale, Track } from '../types';
import { isReviewableNode } from '../types';
import { formatRatingShort, isRated } from '../ratingUtils';
import { nodeArtNeed, trackArtNeed } from '../services/artHeal';
import { CoverArt } from './CoverArt';
import { CreditsContent } from './Credits';
import { FriendsPanel } from './Social';
import { ActivityPage } from './SocialActivity';
import { InboxPage } from './social/SendAndInbox';
import { TastePeoplePage } from './ProfileTaste';
import { NotificationsPage, ReportPage, UnreadBadge, getReportTarget } from './SocialSafety';
import { SettingsPanel, type SettingsPanelProps } from './SettingsPanel';
import { fetchAuthMe } from '../api';
import { openLive } from './live/liveStore';
import { SharePage, sharePageTitle } from './ShareModal';
import { IndexSubpageSlot, getIndexSubpage } from './IndexSubpage';

/**
 * Index: the place for miscellaneous tools and things to explore. It is a drawer (opened from the
 * workspace dock, next to the library button) with its own small page system: the home list, then a
 * page per entry, sliding in and out inside the drawer.
 */

export type IndexPageId = 'home' | 'standouts' | 'top-rated' | 'activity' | 'inbox' | 'taste' | 'notifications' | 'friends' | 'account' | 'settings' | 'credits' | 'report' | 'share' | 'tool';

/**
 * Subpages not listed on the hub: where their back button goes. Everything else goes back to the hub, including
 * subpages with no natural parent (Share): former modals live here as subpages.
 */
export const INDEX_PARENT: Partial<Record<IndexPageId, IndexPageId>> = { report: 'settings' };

/** Where Back goes from a page: its parent, or the hub. Former modals (the 'tool' page) name their own. */
export function indexPageParent(page: IndexPageId): IndexPageId | undefined {
  if (page === 'tool') {
    const p = getIndexSubpage()?.parent;
    return p && p !== 'home' ? p : undefined;
  }
  return INDEX_PARENT[page];
}

export interface IndexEntry {
  /** An Index page, or 'news' and 'live': links that leave the Index for those pages. */
  id: Exclude<IndexPageId, 'home' | 'report' | 'share' | 'tool'> | 'news' | 'live';
  label: string;
  description: string;
  icon: React.ReactNode;
  section: 'Explore' | 'Social' | 'You' | 'About';
  /** Opens a page of the app instead of an Index page (shown with an outward arrow). */
  link?: boolean;
  soon?: boolean;
}

export const INDEX_ENTRIES: IndexEntry[] = [
  {
    id: 'standouts',
    label: 'Standouts',
    description: 'Tracks you marked.',
    icon: <Award size={13} />,
    section: 'Explore',
  },
  {
    id: 'top-rated',
    label: 'Top Rated',
    description: 'Your best, ranked.',
    icon: <Star size={13} />,
    section: 'Explore',
  },
  {
    id: 'news',
    label: 'News',
    description: 'Music news.',
    icon: <Newspaper size={13} />,
    section: 'Explore',
    link: true,
  },
  {
    id: 'live',
    label: 'Live',
    description: 'Concerts and festivals.',
    icon: <Ticket size={13} />,
    section: 'Explore',
    link: true,
  },
  {
    id: 'activity',
    label: 'Activity',
    description: 'What people you follow did.',
    icon: <Activity size={13} />,
    section: 'Social',
  },
  {
    id: 'inbox',
    label: 'Inbox',
    description: 'Music friends sent you.',
    icon: <InboxIcon size={13} />,
    section: 'Social',
  },
  {
    id: 'taste',
    label: 'People with your taste',
    description: 'Best matches you don’t follow.',
    icon: <Sparkles size={13} />,
    section: 'Social',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    description: 'Follows, friends and shows.',
    icon: <Bell size={13} />,
    section: 'Social',
  },
  {
    id: 'friends',
    label: 'Friends',
    description: 'People you follow.',
    icon: <Users size={13} />,
    section: 'Social',
  },
  {
    id: 'account',
    label: 'Account',
    description: 'Sign-in, security.',
    icon: <ShieldCheck size={13} />,
    section: 'You',
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Deezer, interface, keys.',
    icon: <Settings size={13} />,
    section: 'You',
  },
  {
    id: 'credits',
    label: 'Credits',
    description: 'What Yama is built on.',
    icon: <Library size={13} />,
    section: 'About',
  },
];

const SECTIONS: IndexEntry['section'][] = ['Explore', 'Social', 'You', 'About'];

/** One copy of each track (the same song can sit in several crates), first crate wins. */
function uniqueTracks(tracks: Track[]): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const t of tracks) {
    const key = `${t.t}\u0000${t.a}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

function reviewableNodes(nodes: LibraryNode[]): LibraryNode[] {
  const out: LibraryNode[] = [];
  const walk = (list: LibraryNode[]) => {
    for (const n of list) {
      if (isReviewableNode(n)) out.push(n);
      if (n.children.length > 0) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

export interface IndexCounts {
  standouts: number;
  topRated: number;
}

export function useIndexData(library: LibraryNode[], libraryTracks: Track[]) {
  return useMemo(() => {
    const tracks = uniqueTracks(libraryTracks);
    const standouts = tracks.filter(t => t.is_pick);
    const ratedTracks = tracks.filter(t => isRated(t.rating)).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    const nodes = reviewableNodes(library).filter(n => isRated(n.rating));
    nodes.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    const ratedAlbums = nodes.filter(n => n.type === 'Album');
    const ratedArtists = nodes.filter(n => n.type === 'Artist');
    const counts: IndexCounts = {
      standouts: standouts.length,
      topRated: ratedTracks.length + ratedAlbums.length + ratedArtists.length,
    };
    return { standouts, ratedTracks, ratedAlbums, ratedArtists, counts };
  }, [library, libraryTracks]);
}

type IndexData = ReturnType<typeof useIndexData>;

function countFor(id: IndexEntry['id'], counts: IndexCounts): number | null {
  if (id === 'standouts') return counts.standouts;
  if (id === 'top-rated') return counts.topRated;
  return null;
}

/* ------------------------------------------------------------------ pages */

const TrackRow: React.FC<{ t: Track; rank?: number; scale: RateScale; onOpen: () => void }> = ({ t, rank, scale, onOpen }) => (
  <button type="button" className="ix-row" onClick={onOpen} title="Open the crate this track is in">
    {rank !== undefined && <span className="ix-rank mono">{rank}</span>}
    <CoverArt id={`ix-${t.id}`} src={t.cover_url || null} alt={t.al || t.t} size={20} rounded={3} type="track" seed={t.al || t.t} heal={trackArtNeed(t)} />
    <span className="ix-row-title">{t.t}</span>
    <span className="ix-row-sub">{[t.a, t.al].filter(Boolean).join(' · ')}</span>
    {t.is_pick && <Award size={13} className="ix-pick" aria-label="Standout" />}
    {isRated(t.rating) && <span className="ix-score mono">{formatRatingShort(t.rating, scale)}</span>}
  </button>
);

const NodeRow: React.FC<{ n: LibraryNode; rank: number; scale: RateScale; onOpen: () => void }> = ({ n, rank, scale, onOpen }) => (
  <button type="button" className="ix-row" onClick={onOpen}>
    <span className="ix-rank mono">{rank}</span>
    <CoverArt
      id={n.id}
      src={n.cover_url || null}
      heal={nodeArtNeed(n)}
      alt={n.name}
      size={20}
      rounded={n.type === 'Artist' ? 10 : 3}
      type={n.type === 'Artist' ? 'artist' : 'album'}
      seed={n.name}
    />
    <span className="ix-row-title">{n.name}</span>
    <span className="ix-row-sub">{n.type}</span>
    <span className="ix-score mono">{formatRatingShort(n.rating, scale)}</span>
  </button>
);

const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="ix-empty">{children}</p>;

const PAGE_SIZE = 50;

const StandoutsPage: React.FC<{ data: IndexData; scale: RateScale; onOpenNode: (id: string) => void }> = ({ data, scale, onOpenNode }) => {
  const [shown, setShown] = useState(PAGE_SIZE);
  const list = data.standouts;
  return (
    <div className="ix-subpage">
      {list.length === 0 ? (
        <Empty>None yet. Press F on a track.</Empty>
      ) : (
        <div className="ix-list">
          {list.slice(0, shown).map(t => (
            <TrackRow key={t.id} t={t} scale={scale} onOpen={() => onOpenNode(t.node_id)} />
          ))}
        </div>
      )}
      {list.length > shown && (
        <button type="button" className="ix-more" onClick={() => setShown(s => s + PAGE_SIZE)}>
          More ({list.length - shown})
        </button>
      )}
    </div>
  );
};

type RatedKind = 'tracks' | 'albums' | 'artists';

const TopRatedPage: React.FC<{ data: IndexData; scale: RateScale; onOpenNode: (id: string) => void }> = ({ data, scale, onOpenNode }) => {
  const [kind, setKind] = useState<RatedKind>('tracks');
  const [shown, setShown] = useState(PAGE_SIZE);
  const total = kind === 'tracks' ? data.ratedTracks.length : kind === 'albums' ? data.ratedAlbums.length : data.ratedArtists.length;
  const kinds: [RatedKind, string, number][] = [
    ['tracks', 'Tracks', data.ratedTracks.length],
    ['albums', 'Albums', data.ratedAlbums.length],
    ['artists', 'Artists', data.ratedArtists.length],
  ];
  return (
    <div className="ix-subpage">
      <div className="ix-switch" role="group" aria-label="Show rated">
        {kinds.map(([id, label, n]) => (
          <button
            key={id}
            type="button"
            className="ix-switch-btn"
            aria-pressed={kind === id}
            onClick={() => {
              setKind(id);
              setShown(PAGE_SIZE);
            }}
          >
            {label} <span className="ix-switch-count mono">{n}</span>
          </button>
        ))}
      </div>
      {total === 0 ? (
        <Empty>Nothing rated yet.</Empty>
      ) : (
        <div className="ix-list">
          {kind === 'tracks'
            ? data.ratedTracks.slice(0, shown).map((t, i) => (
                <TrackRow key={t.id} t={t} rank={i + 1} scale={scale} onOpen={() => onOpenNode(t.node_id)} />
              ))
            : (kind === 'albums' ? data.ratedAlbums : data.ratedArtists)
                .slice(0, shown)
                .map((n, i) => <NodeRow key={n.id} n={n} rank={i + 1} scale={scale} onOpen={() => onOpenNode(n.id)} />)}
        </div>
      )}
      {total > shown && (
        <button type="button" className="ix-more" onClick={() => setShown(s => s + PAGE_SIZE)}>
          More ({total - shown})
        </button>
      )}
    </div>
  );
};

/** Friends, following, followers and people search for the signed-in account. */
const TastePeopleIndexPage: React.FC = () => {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    fetchAuthMe()
      .then(res => live && setSignedIn(Boolean(res?.authenticated)))
      .catch(() => live && setSignedIn(false));
    return () => {
      live = false;
    };
  }, []);
  return <TastePeoplePage signedIn={signedIn} />;
};

const FriendsPage: React.FC = () => {
  const [me, setMe] = useState<{ username: string; signedIn: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    fetchAuthMe()
      .then(res => live && setMe({ username: res?.user?.username || '', signedIn: Boolean(res?.authenticated) }))
      .catch(() => live && setMe({ username: '', signedIn: false }));
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="ix-subpage">
      {me ? <FriendsPanel username={me.username} signedIn={me.signedIn} /> : <p className="ix-intro">Loading…</p>}
    </div>
  );
};

/** The library row on the Index home: opens the library as an Index tab, or detaches it. */
export interface IndexLibraryLink {
  onOpen: () => void;
  onDetach: () => void;
}

/** The hub: one line per entry, sectioned like the library drawer, with a filter for when it grows. */
const HomePage: React.FC<{
  counts: IndexCounts;
  onNavigate: (p: IndexPageId) => void;
  onOpenNews: () => void;
  library?: IndexLibraryLink;
}> = ({ counts, onNavigate, onOpenNews, library }) => {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const matches = (e: IndexEntry) => !q || `${e.label} ${e.description} ${e.section}`.toLowerCase().includes(q);
  const shown = SECTIONS.map(section => ({ section, entries: INDEX_ENTRIES.filter(e => e.section === section && matches(e)) })).filter(
    g => g.entries.length > 0
  );
  const showLibrary = Boolean(library) && (!q || 'library crates folders'.includes(q));
  return (
    <div className="ix-hub">
      <input
        className="ix-hub-find"
        type="search"
        value={query}
        placeholder="Find in Index"
        aria-label="Find in Index"
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Escape' && query) {
            e.stopPropagation();
            setQuery('');
          }
        }}
      />
      {showLibrary && library && (
        <ul className="ix-hub-list ix-hub-library" aria-label="Library">
          <li className="ix-hub-lib-item">
            <button type="button" className="ix-hub-row" title="Your crates" onClick={library.onOpen}>
              <span className="ix-hub-icon">
                <Library size={13} />
              </span>
              <span className="ix-hub-name">Library</span>
              <ChevronRight size={12} className="ix-hub-chevron" aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ix-hub-detach"
              title="Detach the library into its own drawer"
              aria-label="Detach library"
              onClick={library.onDetach}
            >
              <ArrowUpRight size={12} />
            </button>
          </li>
        </ul>
      )}
      {shown.length === 0 && !showLibrary && <p className="ix-hub-none">No matches.</p>}
      {shown.map(({ section, entries }) => (
        <div key={section} className="ix-hub-section" role="group" aria-label={section}>
          <h3 className="ix-hub-label">{section}</h3>
          <ul className="ix-hub-list">
            {entries.map(e => {
              const count = countFor(e.id, counts);
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    className={`ix-hub-row${e.soon ? ' ix-is-soon' : ''}`}
                    title={e.description}
                    onClick={() => (e.id === 'news' ? onOpenNews() : e.id === 'live' ? openLive() : onNavigate(e.id))}
                  >
                    <span className="ix-hub-icon">{e.icon}</span>
                    <span className="ix-hub-name">{e.label}</span>
                    <span className="ix-hub-desc">{e.description}</span>
                    {e.soon && <span className="ix-hub-soon">Soon</span>}
                    {count !== null && <span className="ix-hub-count mono">{count}</span>}
                    {e.id === 'notifications' && <UnreadBadge />}
                    {e.link ? (
                      <ArrowUpRight size={12} className="ix-hub-chevron ix-hub-link" aria-hidden="true" />
                    ) : (
                      <ChevronRight size={12} className="ix-hub-chevron" aria-hidden="true" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
};

/** Title of an Index page, for the drawer header. */
export function indexPageTitle(page: IndexPageId): string {
  if (page === 'report') {
    const t = getReportTarget();
    return t ? `Report @${t.username}` : 'Report';
  }
  if (page === 'share') return sharePageTitle();
  if (page === 'tool') return getIndexSubpage()?.title ?? 'Index';
  return page === 'home' ? 'Index' : INDEX_ENTRIES.find(e => e.id === page)?.label ?? 'Index';
}

interface IndexDrawerPagesProps {
  page: IndexPageId;
  /** Which way the last move went, for the slide direction. */
  direction: 'forward' | 'back';
  data: IndexData;
  rateScale: RateScale;
  onNavigate: (page: IndexPageId) => void;
  onOpenNode: (nodeId: string) => void;
  settings: SettingsPanelProps;
  /** The Account page's content (signed in: the account; signed out: a sign-in prompt). */
  account: React.ReactNode;
  /** Leaves the Index for the News page. */
  onOpenNews: () => void;
  /** Goes back from a subpage (the Report page's Cancel and Done). */
  onBack: () => void;
  /** The library as an Index tab; left out once the library is detached into its own drawer. */
  library?: IndexLibraryLink;
}

/** The drawer body: one page at a time, keyed so each change slides in. */
export const IndexDrawerPages: React.FC<IndexDrawerPagesProps> = ({
  page,
  direction,
  data,
  rateScale,
  onNavigate,
  onOpenNode,
  settings,
  account,
  onOpenNews,
  onBack,
  library,
}) => (
  <div className="drawer-tree-list custom-fmsort-scrollbar ix-drawer-body" aria-label={indexPageTitle(page)}>
    <div key={page} className={`ix-drawer-page ix-slide-${direction}`}>
      {page === 'home' && <HomePage counts={data.counts} onNavigate={onNavigate} onOpenNews={onOpenNews} library={library} />}
      {page === 'standouts' && <StandoutsPage data={data} scale={rateScale} onOpenNode={onOpenNode} />}
      {page === 'top-rated' && <TopRatedPage data={data} scale={rateScale} onOpenNode={onOpenNode} />}
      {page === 'activity' && <ActivityPage scale={rateScale} />}
      {page === 'taste' && <TastePeopleIndexPage />}
      {page === 'inbox' && <InboxPage />}
      {page === 'notifications' && <NotificationsPage />}
      {page === 'friends' && <FriendsPage />}
      {page === 'account' && account}
      {page === 'settings' && <SettingsPanel {...settings} />}
      {page === 'report' && <ReportPage onDone={onBack} />}
      {page === 'share' && <SharePage onDone={onBack} />}
      {page === 'tool' && <IndexSubpageSlot />}
      {page === 'credits' && (
        <div className="ix-credits">
          <CreditsContent />
        </div>
      )}
    </div>
  </div>
);
