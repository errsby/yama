/**
 * Follows and public profiles. Following each other makes two people friends.
 * Profiles live at /<username>; the app listens for OPEN_PROFILE_EVENT to open one.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Star, Search, User, UserMinus, UserPlus, Users } from 'lucide-react';
import type { LibraryNode, PeopleListKind, PersonSummary, PublicProfile, RateScale, SocialRelation } from '../types';
import { fetchPeople, fetchPublicLibrary, fetchPublicProfile, removeFollower, searchPeople, setFollowing } from '../api';
import { CoverArt } from './CoverArt';
import type { LocalProfileStats } from './LocalProfileHeader';
import { ProfileActivity } from './ProfileActivity';
import { ProfileOverview } from './ProfileOverview';
import { matchKey } from '../services/matchKeys';
import { ProfileTaste, useTasteMatch, type TasteOpenTarget } from './ProfileTaste';
import { useSpringSlide } from '../hooks/useSpringSlide';
import { PageSection } from './PageShell';
import { PrivateProfileNotice, ProfileMoreMenu, REPORT_BLOCKED_EVENT } from './SocialSafety';
import { flattenTracks, fmtTotalRuntime } from '../utils';
import { formatRatingShort, isRated } from '../ratingUtils';
import { isSystemNode } from '../types';
import { getCratePalette } from '../services/crateArt';
import { onViewerChange } from '../services/viewerCaches';
import './Social.css';

export const OPEN_PROFILE_EVENT = 'yama:open-profile';
/** Asks the app to show the sign-in window. */
export const SIGN_IN_EVENT = 'yama:sign-in';

export const openProfile = (username: string) => window.dispatchEvent(new CustomEvent(OPEN_PROFILE_EVENT, { detail: username }));
/** Asks the app to open a profile in a workspace tab: detail { username, switchTo }. */
export const OPEN_PROFILE_TAB_EVENT = 'yama:open-profile-tab';
export const openProfileInTab = (username: string, switchTo: boolean) =>
  window.dispatchEvent(new CustomEvent(OPEN_PROFILE_TAB_EVENT, { detail: { username, switchTo } }));
const askToSignIn = () => window.dispatchEvent(new CustomEvent(SIGN_IN_EVENT));

/** Asks the app to open your own profile with its editor open. */
export const EDIT_PROFILE_EVENT = 'yama:edit-profile';
const editOwnProfile = (open: () => void) => {
  open();
  window.setTimeout(() => window.dispatchEvent(new CustomEvent(EDIT_PROFILE_EVENT)), 0);
};

/** The full address of a profile, for copying and sharing. */
export const profileUrl = (username: string) => `${window.location.origin}/${username}`;

// ---------------------------------------------------------------- follow button

const followLabel = (r: SocialRelation) => (r.friends ? 'Friends' : r.following ? 'Following' : r.followedBy ? 'Follow back' : 'Follow');

export const FollowButton: React.FC<{
  username: string;
  relation: SocialRelation;
  signedIn: boolean;
  onChange?: (relation: SocialRelation) => void;
  compact?: boolean;
}> = ({ username, relation, signedIn, onChange, compact = false }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (relation.self) return null;
  const active = relation.following;

  const toggle = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!signedIn) return askToSignIn();
    setBusy(true);
    setError('');
    try {
      const res = await setFollowing(username, !active);
      onChange?.(res.relation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const label = signedIn ? followLabel(relation) : 'Follow';
  return (
    <span className="soc-follow-wrap">
      <button
        type="button"
        className={`soc-follow ${active ? 'is-on' : ''} ${relation.friends ? 'is-friends' : ''} ${compact ? 'is-compact' : ''}`}
        onClick={toggle}
        disabled={busy}
        aria-pressed={active}
        title={!signedIn ? 'Sign in to follow' : active ? `Unfollow @${username}` : `Follow @${username}`}
      >
        {active ? relation.friends ? <Users size={12} /> : <Check size={12} /> : <UserPlus size={12} />}
        <span className="soc-follow-label">{label}</span>
        {active && <span className="soc-follow-undo">Unfollow</span>}
      </button>
      {error && (
        <span className="soc-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
};

// ---------------------------------------------------------------- people

const PersonRow: React.FC<{
  person: PersonSummary;
  signedIn: boolean;
  onRemoveFollower?: () => void;
  onChange: (relation: SocialRelation) => void;
}> = ({ person, signedIn, onRemoveFollower, onChange }) => (
  <li className="soc-person">
    <a
      className="soc-person-link"
      href={`/${person.username}`}
      onClick={e => {
        if (e.metaKey || e.ctrlKey) {
          // ⌘-click: a background workspace tab; ⌘⇧-click: a tab you switch to
          e.preventDefault();
          openProfileInTab(person.username, e.shiftKey);
          return;
        }
        if (e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        openProfile(person.username);
      }}
      onAuxClick={e => {
        if (e.button === 1) {
          e.preventDefault();
          openProfileInTab(person.username, false);
        }
      }}
    >
      <CoverArt src={person.avatarUrl || null} alt={person.displayName} size={32} type="artist" seed={person.username} rounded="full" />
      <span className="soc-person-text">
        <span className="soc-person-name">
          {person.displayName}
          {person.relation.friends && <span className="soc-badge">Friend</span>}
          {!person.relation.friends && person.relation.followedBy && <span className="soc-badge is-quiet">Follows you</span>}
        </span>
        <span className="soc-person-handle">@{person.username}</span>
        {person.bio && <span className="soc-person-bio">{person.bio}</span>}
      </span>
    </a>
    <span className="soc-person-actions">
      {onRemoveFollower && (
        <button type="button" className="soc-icon-btn" onClick={onRemoveFollower} title={`Remove @${person.username} from your followers`} aria-label={`Remove @${person.username} from your followers`}>
          <UserMinus size={13} />
        </button>
      )}
      <FollowButton username={person.username} relation={person.relation} signedIn={signedIn} onChange={onChange} compact />
    </span>
  </li>
);

const EMPTY_LIST: Record<PeopleListKind, { own: string; other: string }> = {
  friends: {
    own: 'No friends yet.',
    other: 'No friends yet.',
  },
  following: { own: 'Not following anyone.', other: 'Not following anyone.' },
  followers: { own: 'No followers yet.', other: 'No followers yet.' },
};

/** Someone's friends, followers or the people they follow, with follow buttons. */
export const PeopleList: React.FC<{
  username: string;
  kind: PeopleListKind;
  signedIn: boolean;
  own: boolean;
  onCountsChanged?: () => void;
  /** Usernames to leave out (followers who are already listed as friends) */
  exclude?: ReadonlySet<string>;
  /** Called with every username loaded so far */
  onLoaded?: (usernames: string[]) => void;
  /** Text for an empty list, instead of the default */
  emptyText?: string;
}> = ({ username, kind, signedIn, own, onCountsChanged, exclude, onLoaded, emptyText }) => {
  const [people, setPeople] = useState<PersonSummary[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async (offset: number) => {
      setError('');
      try {
        const res = await fetchPeople(username, kind, offset);
        setPeople(prev => (offset === 0 ? res.people : [...(prev || []), ...res.people]));
        setMore(res.more);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load this list.');
        setPeople(prev => prev || []);
      }
    },
    [username, kind]
  );

  useEffect(() => {
    setPeople(null);
    void load(0);
  }, [load]);

  useEffect(() => {
    if (people) onLoaded?.(people.map(p => p.username));
  }, [people, onLoaded]);

  const update = (who: string, relation: SocialRelation) => {
    setPeople(prev => (prev || []).map(p => (p.username === who ? { ...p, relation } : p)));
    onCountsChanged?.();
  };

  if (people === null) return <p className="soc-muted">Loading…</p>;
  if (error && people.length === 0) return <p className="soc-error" role="alert">{error}</p>;
  const shown = exclude ? people.filter(p => !exclude.has(p.username)) : people;
  if (shown.length === 0 && !more) return <p className="soc-muted">{emptyText ?? (own ? EMPTY_LIST[kind].own : EMPTY_LIST[kind].other)}</p>;
  return (
    <>
      <ul className="soc-people">
        {shown.map(p => (
          <PersonRow
            key={p.username}
            person={p}
            signedIn={signedIn}
            onChange={relation => update(p.username, relation)}
            onRemoveFollower={
              own && kind === 'followers'
                ? async () => {
                    try {
                      await removeFollower(p.username);
                      setPeople(prev => (prev || []).filter(x => x.username !== p.username));
                      onCountsChanged?.();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Could not remove that follower.');
                    }
                  }
                : undefined
            }
          />
        ))}
      </ul>
      {error && <p className="soc-error" role="alert">{error}</p>}
      {more && (
        <button type="button" className="soc-more" onClick={() => void load(people.length)}>
          Show more
        </button>
      )}
    </>
  );
};

/** Friends, then who they follow that isn't a friend yet. Followers show only on your own (the server refuses them to anyone else). */
export const FriendsAndFollowers: React.FC<{
  username: string;
  name: string;
  signedIn: boolean;
  own: boolean;
  onCountsChanged?: () => void;
}> = ({ username, signedIn, own, onCountsChanged }) => {
  const [friends, setFriends] = useState<ReadonlySet<string> | null>(null);
  const onFriendsLoaded = useCallback((names: string[]) => setFriends(new Set(names)), []);
  return (
    <>
      <PageSection title="Friends">
        <PeopleList username={username} kind="friends" signedIn={signedIn} own={own} onCountsChanged={onCountsChanged} onLoaded={onFriendsLoaded} />
      </PageSection>
      {own && <PageSection title="Followers" status="Only you" statusTone="off">
        {friends === null ? (
          <p className="soc-muted">Loading…</p>
        ) : (
          <PeopleList
            username={username}
            kind="followers"
            signedIn={signedIn}
            own={own}
            onCountsChanged={onCountsChanged}
            exclude={friends}
            emptyText="All friends."
          />
        )}
      </PageSection>}
      <PageSection title="Following">
        {friends === null ? (
          <p className="soc-muted">Loading…</p>
        ) : (
          <PeopleList
            username={username}
            kind="following"
            signedIn={signedIn}
            own={own}
            onCountsChanged={onCountsChanged}
            exclude={friends}
            emptyText={own ? 'All friends.' : 'No one else.'}
          />
        )}
      </PageSection>
    </>
  );
};

/** Find people by name or username. */
export const PeopleSearch: React.FC<{ signedIn: boolean }> = ({ signedIn }) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PersonSummary[] | null>(null);
  const [error, setError] = useState('');
  const seq = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults(null);
      return;
    }
    const mine = ++seq.current;
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchPeople(q);
        if (mine === seq.current) {
          setResults(res.people);
          setError('');
        }
      } catch (err) {
        if (mine === seq.current) setError(err instanceof Error ? err.message : 'Search failed.');
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [query]);

  return (
    <div className="soc-search">
      <label className="soc-search-box">
        <Search size={13} aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="Find people"
          aria-label="Find people by name or username"
          onKeyDown={e => e.stopPropagation()}
        />
      </label>
      {error && <p className="soc-error" role="alert">{error}</p>}
      {results && results.length === 0 && <p className="soc-muted">No matches.</p>}
      {results && results.length > 0 && (
        <ul className="soc-people">
          {results.map(p => (
            <PersonRow
              key={p.username}
              person={p}
              signedIn={signedIn}
              onChange={relation => setResults(prev => (prev || []).map(x => (x.username === p.username ? { ...x, relation } : x)))}
            />
          ))}
        </ul>
      )}
    </div>
  );
};

// ---------------------------------------------------------------- Friends (Index drawer page)

/** The Index drawer's Friends page: your friends, who you follow, your followers, and search. */
export const FriendsPanel: React.FC<{ username: string; signedIn: boolean }> = ({ username, signedIn }) => {
  if (!signedIn || !username) {
    return (
      <div className="soc-panel">
        <p className="soc-muted">Sign in to follow people.</p>
        <button type="button" className="soc-follow" onClick={askToSignIn}>
          Sign in
        </button>
        <PeopleSearch signedIn={false} />
      </div>
    );
  }
  return (
    <div className="soc-panel">
      <PeopleSearch signedIn />
      <FriendsAndFollowers username={username} name="you" signedIn own />
      <p className="soc-muted soc-share">
        <a
          href={`/${username}`}
          onClick={e => {
            e.preventDefault();
            openProfile(username);
          }}
        >
          {window.location.host}/{username}
        </a>
      </p>
    </div>
  );
};

// ---------------------------------------------------------------- public profile page

// ---------------------------------------------------------------- someone's library, read-only

const nodeKind = (n: LibraryNode) => (n.type === 'Folder' ? 'folder' : n.type === 'Artist' ? 'artist' : n.type === 'Playlist' ? 'playlist' : 'album');
const trackLength = (sec: number) => (sec > 0 ? `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}` : '');

/** Browse a whole library: the crates at each level, the tracks of the open one, and a filter over everything below it. */
/** Someone's library on their profile: exactly the table you see on your own Library tab, read-only. */
const PublicLibrary: React.FC<{
  username: string;
  library: LibraryNode[];
  renderTable?: (library: LibraryNode[], ownerName: string) => React.ReactNode;
}> = ({ username, library, renderTable }) => <>{renderTable?.(library, username) ?? null}</>;

type PublicTab = 'overview' | 'taste' | 'history' | 'splats' | 'library' | 'friends';

function libraryStats(nodes: LibraryNode[]): LocalProfileStats {
  const tracks = nodes.flatMap(n => flattenTracks(n));
  let crateCount = 0;
  let albumCount = 0;
  const walk = (list: LibraryNode[]) => {
    for (const n of list) {
      crateCount++;
      if (n.type === 'Album') albumCount++;
      if (n.children?.length) walk(n.children);
    }
  };
  walk(nodes);
  return {
    rootCrateCount: nodes.length,
    crateCount,
    albumCount,
    trackCount: tracks.length,
    runtime: fmtTotalRuntime(tracks),
    ratedCount: tracks.filter(t => isRated(t.rating)).length,
    standoutsCount: tracks.filter(t => Boolean(t.is_pick)).length,
  };
}


/** ymfm.pw/<username>: anyone's profile, readable signed out; following needs an account. */
/**
 * Profiles seen this session, so a profile tab you switch back to shows at once (refreshed quietly
 * behind it) instead of "Loading…". Background tabs prefetch into it.
 */
const publicProfileCache = new Map<string, { profile?: PublicProfile; tree?: LibraryNode[] }>();
const profileCacheKey = (username: string) => username.toLowerCase();
// What a profile shows depends on who is looking (privacy, follows)
onViewerChange(() => publicProfileCache.clear());
const cachePublicProfile = (username: string, part: { profile?: PublicProfile; tree?: LibraryNode[] }) => {
  const key = profileCacheKey(username);
  publicProfileCache.set(key, { ...publicProfileCache.get(key), ...part });
};
/** Loads a profile and its library into the cache (a background tab, before it is opened). */
const profilePrefetches = new Set<string>();
export const prefetchPublicProfile = (username: string) => {
  const key = profileCacheKey(username);
  if (!key || publicProfileCache.get(key)?.profile || profilePrefetches.has(key)) return;
  profilePrefetches.add(key);
  Promise.allSettled([
    fetchPublicProfile(key).then(res => cachePublicProfile(key, { profile: res.profile })),
    fetchPublicLibrary(key).then(res => cachePublicProfile(key, { tree: res.tree })),
  ]).finally(() => profilePrefetches.delete(key));
};

export const PublicProfilePage: React.FC<{
  username: string;
  signedIn: boolean;
  rateScale: RateScale;
  rateModeEnabled?: boolean;
  /** Opens your own profile; absent when signed out. */
  onOpenOwnProfile?: () => void;
  /** The "Profile" breadcrumb opens the search on its Profiles tab. */
  onOpenProfileSearch?: () => void;
  /** Where the workspace dock sits as a bar: at the foot of the header, as on your own profile. */
  renderBarSlot?: (inHero: boolean) => React.ReactNode;
  /** Draws a library with the same table as your own, read-only (supplied by the app). */
  renderLibraryTable?: (library: LibraryNode[], ownerName: string) => React.ReactNode;
  /** Called with the profile once it loads (the app names the workspace tab after it). */
  onProfileLoaded?: (profile: PublicProfile) => void;
  /** Whether the workspace tabs sit in this header as a bar; when they float, the profile's tabs slide to the left. */
  wsDocked?: boolean;
  /** Opens an album, artist or track from the Taste tab (your copy if you have one, else its page). */
  onOpenTasteItem?: (target: TasteOpenTarget) => void;
}> = ({ username, signedIn, rateScale, onOpenOwnProfile, onOpenProfileSearch, renderBarSlot, renderLibraryTable, onProfileLoaded, wsDocked = true, onOpenTasteItem }) => {
  const onProfileLoadedRef = useRef(onProfileLoaded);
  onProfileLoadedRef.current = onProfileLoaded;
  const [profile, setProfile] = useState<PublicProfile | null>(() => publicProfileCache.get(profileCacheKey(username))?.profile || null);
  const [tree, setTree] = useState<LibraryNode[]>(() => publicProfileCache.get(profileCacheKey(username))?.tree || []);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [tab, setTab] = useState<PublicTab>('overview');
  const tabsSlideRef = useSpringSlide<HTMLDivElement>(wsDocked);
  // Taste match: loaded when someone else's profile opens (the badge and the Taste tab share it)
  const taste = useTasteMatch(username, signedIn, Boolean(profile && !profile.private && !profile.relation.self));
  // "You both" on their lists: what you both rated highly (the Taste tab's shared favourites)
  const bothLove = useMemo(
    () => (taste.status === 'ready' && taste.data.available ? new Set(taste.data.favourites.map(r => `${r.kind}|${matchKey(r.name)}`)) : undefined),
    [taste]
  );

  const reloadProfile = useCallback(async () => {
    try {
      const res = await fetchPublicProfile(username);
      cachePublicProfile(username, { profile: res.profile });
      setProfile(res.profile);
      onProfileLoadedRef.current?.(res.profile);
    } catch (err) {
      setError({ status: (err as { status?: number }).status || 0, message: err instanceof Error ? err.message : 'Could not load this profile.' });
    }
  }, [username]);
  // Blocked from the Report page: this profile reloads (and shows as blocked)
  useEffect(() => {
    const onBlocked = (e: Event) => {
      if (String((e as CustomEvent).detail || '').toLowerCase() === username.toLowerCase()) void reloadProfile();
    };
    window.addEventListener(REPORT_BLOCKED_EVENT, onBlocked);
    return () => window.removeEventListener(REPORT_BLOCKED_EVENT, onBlocked);
  }, [username, reloadProfile]);

  // A profile seen before shows straight from the cache and refreshes behind it
  const shownUsernameRef = useRef<string | null>(null);
  useEffect(() => {
    const cached = publicProfileCache.get(profileCacheKey(username));
    if (shownUsernameRef.current !== null && shownUsernameRef.current !== username) {
      setTab('overview');
    }
    shownUsernameRef.current = username;
    setProfile(cached?.profile || null);
    setTree(cached?.tree || []);
    setError(null);
    if (cached?.profile) onProfileLoadedRef.current?.(cached.profile);
    void reloadProfile();
    fetchPublicLibrary(username)
      .then(res => {
        cachePublicProfile(username, { tree: res.tree });
        setTree(res.tree);
      })
      .catch(() => {
        if (!cached?.tree) setTree([]);
      });
  }, [username, reloadProfile]);

  const library = useMemo(() => tree.filter(n => !isSystemNode(n.id)), [tree]);
  const libraryTracks = useMemo(() => library.flatMap(n => flattenTracks(n)), [library]);
  const stats = useMemo(() => libraryStats(library), [library]);
  const mosaic = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const t of libraryTracks) {
      if (t.cover_url && !seen.has(t.cover_url)) {
        seen.add(t.cover_url);
        out.push(t.cover_url);
        if (out.length >= 12) break;
      }
    }
    return out;
  }, [libraryTracks]);
  const splatCount = useMemo(() => tree.find(n => isSystemNode(n.id))?.tracks.length ?? 0, [tree]);

  if (error) {
    return (
      <div className="container-detail-view page-enter soc-page">
        <div className="soc-missing">
          <h2>{error.status === 404 ? `There’s no one at /${username}` : 'This profile didn’t load'}</h2>
          <p className="soc-muted">{error.status === 404 ? 'Check the spelling, or search for people from the Index.' : error.message}</p>
        </div>
        {renderBarSlot?.(false)}
      </div>
    );
  }
  if (!profile)
    return (
      <div className="container-detail-view page-enter soc-page">
        {renderBarSlot?.(false)}
        <p className="soc-muted soc-loading">Loading @{username}…</p>
      </div>
    );
  if (profile.private)
    return (
      <div className="container-detail-view page-enter soc-page">
        {renderBarSlot?.(false)}
        <PrivateProfileNotice
          profile={profile}
          signedIn={signedIn}
          follow={
            <FollowButton
              username={profile.username}
              relation={profile.relation}
              signedIn={signedIn}
              onChange={relation => {
                setProfile(p => (p ? { ...p, relation } : p));
                void reloadProfile();
              }}
            />
          }
        />
      </div>
    );

  const accent = profile.accentColor || '#38bdf8';
  const tabs: Array<{ id: PublicTab; label: string; count?: number; icon?: React.ReactNode }> = [
    {
      id: 'overview',
      label: `@${profile.username}`,
      icon: <CoverArt src={profile.avatarUrl || null} alt="" size={16} type="artist" seed={profile.username} rounded="full" />,
    },
    ...(profile.relation.self
      ? []
      : [
          {
            id: 'taste' as const,
            // The match lives on its tab, not in the header
            label: taste.status === 'ready' && taste.data.available && taste.data.score !== null ? `Taste · ${taste.data.score}%` : 'Taste',
          },
        ]),
    { id: 'library', label: 'Library', count: stats.trackCount },
    { id: 'splats', label: 'Splats', count: splatCount },
    { id: 'history', label: 'History' },
    { id: 'friends', label: 'Friends', count: profile.counts.friends },
  ];
  return (
    <div className="container-detail-view page-enter soc-page">
      <div className="active-hero-banner profile-hero-banner">
        <div className="hero-backdrop" aria-hidden="true">
          <div
            className="hero-backdrop-glow"
            style={{
              background: `radial-gradient(ellipse 85% 90% at 18% 30%, ${accent}36 0%, transparent 70%), radial-gradient(ellipse 70% 70% at 85% 60%, ${getCratePalette(profile.displayName)[2]}26 0%, transparent 65%)`,
              filter: 'blur(36px)',
            }}
          />
          {mosaic.length > 0 && (
            <div className="profile-hero-mosaic">
              {mosaic.map((src, i) => (
                <div key={`${src}-${i}`} className="profile-hero-mosaic-tile" style={{ backgroundImage: `url(${src})` }} />
              ))}
            </div>
          )}
          <div className="hero-backdrop-scrim" />
        </div>
        <div className="hero-top-nav-bar">
          <div className="hero-nav-left">
            <nav className="unified-crumbs" aria-label="Breadcrumb">
              {onOpenProfileSearch ? (
                <button
                  type="button"
                  className="crumb-link root-crumb soc-crumb-button"
                  onClick={onOpenProfileSearch}
                  title="Search profiles"
                  style={{ color: accent }}
                >
                  <User size={13} style={{ marginRight: 4 }} />
                  <span>Profile</span>
                </button>
              ) : (
                <span className="root-crumb soc-crumb-static" style={{ color: accent }}>
                  <User size={13} style={{ marginRight: 4 }} />
                  <span>Profile</span>
                </span>
              )}
              <span className="crumb-sep">/</span>
              <b className="crumb-current" aria-current="page">
                {profile.displayName}
              </b>
            </nav>
          </div>
          <div className="hero-top-actions-spacer" />
        </div>
        <div className="active-hero-content">
          <div className="hero-main-left">
            <CoverArt
              src={profile.avatarUrl || null}
              alt={profile.displayName}
              size={92}
              type="artist"
              seed={profile.username}
              rounded="full"
              style={{ boxShadow: `0 0 0 2px ${accent}88, 0 8px 24px rgba(0,0,0,0.6)` }}
            />
            <div className="active-hero-meta">
              <div className="active-hero-badge-row">
                <span className="active-hero-badge">PROFILE</span>
              </div>
              <h2 className="active-hero-title">{profile.displayName}</h2>
              {/* Everything else about the person (level, details, taste match) is on the overview and Taste tabs */}
              <div className="active-hero-sub soc-hero-sub">
                <span style={{ color: '#fafafa', fontWeight: 500 }}>@{profile.username}</span>
              </div>
            </div>
          </div>
          <div className="soc-hero-actions">
            {profile.relation.self ? (
              onOpenOwnProfile ? (
                <button type="button" className="hero-edit-profile-btn" onClick={() => editOwnProfile(onOpenOwnProfile)}>
                  Edit profile
                </button>
              ) : (
                <span className="soc-muted">This is your profile</span>
              )
            ) : (
              <FollowButton
                username={profile.username}
                relation={profile.relation}
                signedIn={signedIn}
                onChange={relation => {
                  setProfile(p => (p ? { ...p, relation } : p));
                  void reloadProfile();
                }}
              />
            )}
            {!profile.relation.self && <ProfileMoreMenu username={profile.username} displayName={profile.displayName} avatarUrl={profile.avatarUrl} signedIn={signedIn} onBlocked={() => void reloadProfile()} />}
          </div>
        </div>
        {/* Foot of the header: workspace tabs (when docked as a bar) and this profile's tabs, as on your own profile */}
        <div className={`page-head-foot is-in-hero${wsDocked ? '' : ' is-ws-floating'}`}>
          {renderBarSlot?.(true)}
          <div className="page-head-foot-tabs is-profile-tabs">
            <div ref={tabsSlideRef} className="pa-tabs-slide">
            <nav className="feed-tabs pa-tabs" aria-label={`${profile.displayName}’s profile`}>
              {tabs.map(t => (
                <button key={t.id} type="button" className={`feed-tab ${tab === t.id ? 'active' : ''}${t.id === 'overview' ? ' is-owner-tab' : ''}`} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
                  {t.icon && <span className="po-tab-avatar">{t.icon}</span>}
                  {t.label}
                  {t.count ? <span className="feed-tab-count">{t.count}</span> : null}
                </button>
              ))}
            </nav>
            </div>
          </div>
        </div>
      </div>

      {tab === 'overview' && (
        <ProfileOverview
          key={profile.username}
          person={{ ...profile, self: profile.relation.self }}
          library={library}
          tree={tree}
          stats={stats}
          rateScale={rateScale}
          onOpen={target => setTab(target)}
          bothLove={bothLove}
        />
      )}
      {tab === 'taste' && !profile.relation.self && (
        <ProfileTaste key={profile.username} state={taste} name={profile.displayName} accent={accent} scale={rateScale} onOpenItem={onOpenTasteItem} />
      )}
      {(tab === 'history' || tab === 'splats') && (
        <ProfileActivity tab={tab} onTabChange={() => {}} tree={tree} library={library} libraryTracks={libraryTracks} rateScale={rateScale} />
      )}
      {tab === 'library' && (
        <div className="page-enter">
          <PublicLibrary key={profile.username} username={profile.username} library={library} renderTable={renderLibraryTable} />
        </div>
      )}
      {tab === 'friends' && (
        <div className="pa-wrap page-enter">
          <FriendsAndFollowers
            key={profile.username}
            username={profile.username}
            name={profile.displayName}
            signedIn={signedIn}
            own={profile.relation.self}
            onCountsChanged={() => void reloadProfile()}
          />
        </div>
      )}
    </div>
  );
};
