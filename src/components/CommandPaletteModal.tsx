import React, { useState, useEffect, useRef } from 'react';
import type { LibraryNode, DeezerSession, PersonSummary, Track } from '../types';
import { getAllNodes, findNodePath } from '../utils';
import { nodeArtNeed, trackArtNeed } from '../services/artHeal';
import { CoverArt } from './CoverArt';
import {
  Radio,
  KeyRound,
  Unlink,
  Compass,
  Folder,
  User,
  Newspaper,
  Loader2,
  Sparkles,
  Star,
  Ticket,
} from 'lucide-react';
import {
  discoverPeople,
  prefetchDiscoverPage,
  searchDiscover,
  searchPeople,
  type DiscoverArtistSummary,
  type DiscoverReleaseSummary,
  type DiscoverTrackSummary,
} from '../api';
import {
  clearRecentSearches,
  loadRecentDiscover,
  loadRecentLibrary,
  rememberDiscoverSelection,
  rememberLibrarySelection,
  type RecentLibraryRef,
} from '../services/recentSearches';
import { mod } from '../keyLabels';
import { openProfile } from './Social';
import { hayMatches, parseSearchQuery, searchHay } from '../services/searchText';

/** The palette's tabs. Profiles searches people on Yama and opens their profile. */
export type PaletteMode = 'library' | 'discover' | 'profiles';

export type DiscoverItem =
  | {
      kind: 'discover-artist';
      id: number;
      name: string;
      thumb: string;
      nbAlbum: number;
    }
  | {
      kind: 'discover-album';
      id: number;
      title: string;
      artist: string;
      year: number;
      thumb: string;
      trackCount: number;
    }
  | {
      kind: 'discover-track';
      id: number;
      title: string;
      artist: string;
      album: string;
      duration: number;
      cover: string;
      preview: string;
      isrc?: string;
      year?: number;
      albumId?: number;
      artistId?: number;
    };

interface Props {
  isOpen: boolean;
  onClose: () => void;
  allTreeNodes: LibraryNode[];
  onSelectNode: (node: LibraryNode) => void;
  onSelectLibraryTrack?: (track: Track, node: LibraryNode) => void;
  onSelectDiscoverItem?: (item: DiscoverItem) => void;
  deezerSession?: DeezerSession | null;
  onLinkArl?: (arl: string) => void;
  onUnlinkDeezer?: () => void;
  initialMode?: PaletteMode;
  /** Colour of the Profiles tab, the viewer's profile accent. */
  profileAccent?: string;
  disableDiscovery?: boolean;
  rateModeEnabled?: boolean;
  onToggleRateMode?: () => void;
  onOpenProfile?: () => void;
  onOpenMedia?: () => void;
  /** Opens Live, on a search when something follows ">live". */
  onOpenLive?: (query: string) => void;
  onTriggerDidYouKnow?: () => void;
  /** Opens a library page in a workspace tab (⌘↵ / ⌘-click: in the background; with ⇧: switching to it). */
  onOpenNodeInNewTab?: (node: LibraryNode, switchTo: boolean) => void;
  /** Opens someone's profile in a workspace tab, the same way. */
  onOpenProfileInNewTab?: (username: string, switchTo: boolean) => void;
}

type NewTabEvent = { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; button?: number };
/** ⌘/Ctrl or the middle button opens in a new tab; ⇧ with ⌘ switches to it. */
const wantsNewTab = (e: NewTabEvent) => e.metaKey || e.ctrlKey || e.button === 1;

type PaletteLibraryItem =
  | {
      kind: 'command';
      id: string;
      title: string;
      subtitle: string;
      badge?: string;
      icon: React.ReactNode;
      onSelect: () => void;
    }
  | {
      kind: 'node';
      node: LibraryNode;
    }
  | {
      kind: 'track';
      track: Track;
      node: LibraryNode;
    };

function fmtTrackDuration(sec: number): string {
  if (!sec || isNaN(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export const CommandPaletteModal: React.FC<Props> = ({
  isOpen,
  onClose,
  allTreeNodes,
  onSelectNode,
  onSelectLibraryTrack,
  onSelectDiscoverItem,
  deezerSession,
  onLinkArl,
  onUnlinkDeezer,
  initialMode = 'library',
  profileAccent = '#38bdf8',
  disableDiscovery = false,
  rateModeEnabled = false,
  onToggleRateMode,
  onOpenProfile,
  onOpenMedia,
  onOpenLive,
  onOpenNodeInNewTab,
  onOpenProfileInNewTab,
  onTriggerDidYouKnow,
}) => {
  const startMode = (m: PaletteMode): PaletteMode => (disableDiscovery && m === 'discover' ? 'library' : m);
  const [mode, setMode] = useState<PaletteMode>(startMode(initialMode));
  const modes: PaletteMode[] = disableDiscovery ? ['library', 'profiles'] : ['library', 'discover', 'profiles'];
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const [discoverResults, setDiscoverResults] = useState<{
    artists: DiscoverArtistSummary[];
    albums: DiscoverReleaseSummary[];
    tracks: DiscoverTrackSummary[];
  }>({ artists: [], albums: [], tracks: [] });

  // Profiles: search results while typing, and people to look at while the box is empty
  const [people, setPeople] = useState<PersonSummary[]>([]);
  const [suggestedPeople, setSuggestedPeople] = useState<PersonSummary[] | null>(null);
  const [peopleError, setPeopleError] = useState('');

  const [recentLibrary, setRecentLibrary] = useState<RecentLibraryRef[]>([]);
  const [recentDiscover, setRecentDiscover] = useState<DiscoverItem[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      setDiscoverResults({ artists: [], albums: [], tracks: [] });
      setIsSearching(false);
      setRecentLibrary(loadRecentLibrary());
      setRecentDiscover(loadRecentDiscover());
      setMode(startMode(initialMode));
      setPeople([]);
      setSuggestedPeople(null);
      setPeopleError('');
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [isOpen, initialMode, disableDiscovery]);

  const rawQ = query.trim();
  const isCommandMode = rawQ.startsWith('>');

  // Debounced search for Discover mode (skipped while typing '>' commands)
  useEffect(() => {
    if (!isOpen || mode !== 'discover' || disableDiscovery || isCommandMode) {
      setIsSearching(false);
      return;
    }
    if (!rawQ) {
      setDiscoverResults({ artists: [], albums: [], tracks: [] });
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    const timer = setTimeout(async () => {
      try {
        const res = await searchDiscover(rawQ);
        setDiscoverResults(res);
      } catch (err) {
        console.warn('Discover search error:', err);
        setDiscoverResults({ artists: [], albums: [], tracks: [] });
      } finally {
        setIsSearching(false);
      }
    }, 240);

    return () => clearTimeout(timer);
  }, [rawQ, mode, isOpen, disableDiscovery, isCommandMode]);

  // Profiles: people search while typing, suggestions (fetched once per opening) while empty
  useEffect(() => {
    if (!isOpen || mode !== 'profiles' || isCommandMode) return;
    let live = true;
    if (!rawQ) {
      if (suggestedPeople) return;
      setIsSearching(true);
      discoverPeople()
        .then(res => live && (setSuggestedPeople(res.people), setPeopleError('')))
        .catch(err => live && (setSuggestedPeople([]), setPeopleError(err instanceof Error ? err.message : 'Could not load people.')))
        .finally(() => live && setIsSearching(false));
      return () => {
        live = false;
      };
    }
    setIsSearching(true);
    const timer = setTimeout(() => {
      searchPeople(rawQ)
        .then(res => live && (setPeople(res.people), setPeopleError('')))
        .catch(err => live && (setPeople([]), setPeopleError(err instanceof Error ? err.message : 'Search failed.')))
        .finally(() => live && setIsSearching(false));
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [rawQ, mode, isOpen, isCommandMode, suggestedPeople]);

  useEffect(() => {
    const el = resultsRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, mode, query]);

  // The highlighted Discover result (the first one, or the one under the pointer or keys) starts loading its
  // page before it is picked, so picking it opens the page at once
  const highlightedDiscover = useRef<DiscoverItem | undefined>(undefined);
  useEffect(() => {
    const item = highlightedDiscover.current;
    if (!isOpen || mode !== 'discover' || !item) return;
    const timer = setTimeout(() => {
      if (item.kind === 'discover-artist') prefetchDiscoverPage('artist', item.id);
      else if (item.kind === 'discover-album') prefetchDiscoverPage('album', item.id);
      else prefetchDiscoverPage('album', item.albumId);
    }, 120);
    return () => clearTimeout(timer);
  }, [isOpen, mode, selectedIndex, discoverResults, recentDiscover]);

  if (!isOpen) return null;

  const allNodes = getAllNodes(allTreeNodes);
  const q = rawQ.toLowerCase();
  // Accents, curly quotes and punctuation never stop a match (services/searchText)
  const searchQ = parseSearchQuery(rawQ);

  // Commands are ONLY surfaced when '>' is placed at the start of the query
  const commands: PaletteLibraryItem[] = [];
  const cmdRaw = isCommandMode ? rawQ.slice(1).trim() : '';
  const cmdQ = cmdRaw.toLowerCase();
  const arlMatch = isCommandMode ? cmdRaw.match(/^(?:fs\s+)?(?:darl|dlink)(?:\s+(.+))?$/i) : null;
  const isDunlinkMatch = isCommandMode && /^(?:fs\s+)?dunlink$/i.test(cmdQ);

  if (isCommandMode) {
    if (arlMatch) {
      const passedArl = arlMatch[1] ? arlMatch[1].trim() : '';
      if (passedArl) {
        commands.push({
          kind: 'command',
          id: 'cmd-darl-exec',
          title: `fs darl ${passedArl.length > 24 ? passedArl.slice(0, 24) + '...' : passedArl}`,
          subtitle: `Link Deezer subscriber session now (${passedArl.length} chars)`,
          badge: 'Press Enter to Link',
          icon: <KeyRound size={16} style={{ color: '#34d399' }} />,
          onSelect: () => {
            onLinkArl?.(passedArl);
            onClose();
          },
        });
      } else {
        const isLinked = Boolean(deezerSession?.isLinked && deezerSession?.user);
        commands.push({
          kind: 'command',
          id: 'cmd-darl-prompt',
          title: 'fs darl <ARLHERE>',
          subtitle: isLinked
            ? `Currently linked as @${deezerSession?.user?.name} (${deezerSession?.user?.subscriptionType}). Enter new code to update.`
            : 'Type or paste your Deezer ARL cookie directly after ">fs darl "',
          badge: 'Enter code',
          icon: <KeyRound size={16} style={{ color: '#34d399' }} />,
          onSelect: () => {
            setQuery('>fs darl ');
            inputRef.current?.focus();
          },
        });
      }
    }

    if (!arlMatch && (!cmdQ || 'fs darl dlink link deezer arl'.includes(cmdQ) || cmdQ.includes('darl') || cmdQ.includes('deezer'))) {
      const isLinked = Boolean(deezerSession?.isLinked && deezerSession?.user);
      commands.push({
        kind: 'command',
        id: 'cmd-darl-guide',
        title: 'fs darl <ARLHERE>',
        subtitle: isLinked
          ? `Linked as @${deezerSession?.user?.name} (${deezerSession?.user?.subscriptionType})`
          : 'Link Deezer subscriber account directly with your ARL cookie code',
        badge: isLinked ? 'Linked' : 'Command',
        icon: <Radio size={16} style={{ color: isLinked ? '#10b981' : '#34d399' }} />,
        onSelect: () => {
          setQuery('>fs darl ');
          inputRef.current?.focus();
        },
      });
    }

    const isLinked = Boolean(deezerSession?.isLinked && deezerSession?.user);
    if (
      isDunlinkMatch ||
      (isLinked && (!cmdQ || 'fs dunlink unlink disconnect deezer'.includes(cmdQ) || cmdQ.includes('unlink')))
    ) {
      commands.push({
        kind: 'command',
        id: 'cmd-dunlink',
        title: 'fs dunlink',
        subtitle: 'Disconnect local Deezer browser session and disable playback controls',
        badge: isDunlinkMatch ? 'Press Enter to Unlink' : 'Unlink',
        icon: <Unlink size={16} style={{ color: '#ef4444' }} />,
        onSelect: () => {
          onUnlinkDeezer?.();
          onClose();
        },
      });
    }

    if (onToggleRateMode && (!cmdQ || 'rate mode review rating notes'.includes(cmdQ) || cmdQ.includes('rate'))) {
      commands.push({
        kind: 'command',
        id: 'cmd-toggle-rate-mode',
        title: rateModeEnabled ? 'Disable Rate Mode' : 'Enable Rate Mode',
        subtitle: rateModeEnabled
          ? 'Turn off Rate Mode (ratings, notes, standouts)'
          : 'Enable Rate Mode: star/numeric ratings, notes, standouts & score breakdowns',
        badge: rateModeEnabled ? 'ACTIVE' : 'OFF',
        icon: <Star size={16} style={{ color: '#fbbf24', fill: rateModeEnabled ? '#fbbf24' : 'none' }} />,
        onSelect: () => {
          onToggleRateMode();
          onClose();
        },
      });
    }

    if (onOpenProfile && (!cmdQ || 'profile user @ /profile'.includes(cmdQ) || cmdQ.includes('profile'))) {
      commands.push({
        kind: 'command',
        id: 'cmd-open-local-profile',
        title: 'Profile',
        subtitle: 'View your profile & indexed library (/profile)',
        badge: '/profile',
        icon: <User size={16} style={{ color: '#38bdf8' }} />,
        onSelect: () => {
          onOpenProfile();
          onClose();
        },
      });
    }

    if (onOpenMedia && (!cmdQ || 'media news wire sections headlines'.includes(cmdQ) || cmdQ.includes('media') || cmdQ.includes('news'))) {
      commands.push({
        kind: 'command',
        id: 'cmd-open-media-center',
        title: 'Media Center — Music Wire',
        subtitle: 'Music news sections & global wire',
        badge: 'MEDIA',
        icon: <Newspaper size={16} style={{ color: '#f3a87b' }} />,
        onSelect: () => {
          onOpenMedia();
          onClose();
        },
      });
    }

    const liveQuery = cmdRaw.match(/^(?:live|shows|gigs|concerts)\s+(.+)$/i)?.[1]?.trim() || '';
    if (onOpenLive && (!cmdQ || liveQuery || 'live concerts gigs shows festivals tickets tour'.includes(cmdQ))) {
      commands.push({
        kind: 'command',
        id: 'cmd-open-live',
        title: liveQuery ? `Live: ${liveQuery}` : 'Live',
        subtitle: liveQuery ? 'Find shows by artist, venue, festival or city' : 'Concerts and festivals near you and anywhere. Add a name to search',
        badge: '/live',
        icon: <Ticket size={16} style={{ color: '#f3a87b' }} />,
        onSelect: () => {
          onOpenLive(liveQuery);
          onClose();
        },
      });
    }

    if (
      onTriggerDidYouKnow &&
      (!cmdQ || 'did you know fact insight trivia taste random'.includes(cmdQ) || cmdQ.includes('fact') || cmdQ.includes('did'))
    ) {
      commands.push({
        kind: 'command',
        id: 'cmd-did-you-know-fact',
        title: 'Did You Know? — Artist News & Facts',
        subtitle: 'News, personal facts, new releases and links for the artists you love',
        badge: 'QUIZ',
        icon: <Sparkles size={16} style={{ color: '#fbbf24' }} />,
        onSelect: () => {
          onClose();
          onTriggerDidYouKnow();
        },
      });
    }
  }

  // Library music search (crates/artists/albums/playlists + indexed tracks)
  const nodeMatches: PaletteLibraryItem[] = isCommandMode
    ? []
    : allNodes
        .filter(n => {
          if (!searchQ) return true;
          return hayMatches(searchHay(n.name, n.type, n.category), searchQ);
        })
        .slice(0, q ? 12 : 18)
        .map(node => ({ kind: 'node', node }));

  const trackMatches: PaletteLibraryItem[] = [];
  if (!isCommandMode && q) {
    for (const node of allNodes) {
      if (trackMatches.length >= 16) break;
      for (const track of node.tracks || []) {
        if (hayMatches(searchHay(track.t, track.a, track.al, track.c, track.y), searchQ)) {
          trackMatches.push({ kind: 'track', track, node });
          if (trackMatches.length >= 16) break;
        }
      }
    }
  }

  // Recently opened results, shown while the search box is empty (entries deleted since are skipped)
  const recentLibraryItems: PaletteLibraryItem[] = [];
  if (!isCommandMode && !q) {
    for (const ref of recentLibrary) {
      const node = allNodes.find(n => n.id === ref.nodeId);
      if (!node) continue;
      if (ref.kind === 'node') {
        recentLibraryItems.push({ kind: 'node', node });
      } else {
        const track = (node.tracks || []).find(t => t.id === ref.trackId);
        if (track) recentLibraryItems.push({ kind: 'track', track, node });
      }
    }
  }
  const recentNodeIds = new Set(recentLibraryItems.map(i => (i.kind === 'node' ? i.node.id : '')));

  const libraryItems: PaletteLibraryItem[] = isCommandMode
    ? commands
    : [
        ...recentLibraryItems,
        ...nodeMatches.filter(i => i.kind !== 'node' || !recentNodeIds.has(i.node.id)),
        ...trackMatches,
      ];

  const showingRecents = !isCommandMode && !q && mode !== 'profiles';
  const recentCount = !showingRecents
    ? 0
    : mode === 'library'
      ? recentLibraryItems.length
      : recentDiscover.length;

  const handleClearRecents = () => {
    if (mode === 'profiles') return;
    clearRecentSearches(mode);
    if (mode === 'library') setRecentLibrary([]);
    else setRecentDiscover([]);
    setSelectedIndex(0);
    inputRef.current?.focus();
  };

  const selectLibraryNode = (node: LibraryNode, e?: NewTabEvent) => {
    rememberLibrarySelection({ kind: 'node', nodeId: node.id });
    if (e && wantsNewTab(e) && onOpenNodeInNewTab) {
      const switchTo = e.shiftKey;
      onOpenNodeInNewTab(node, switchTo);
      // Background tabs keep the search open, to open several
      if (switchTo) onClose();
      return;
    }
    onSelectNode(node);
    onClose();
  };

  const selectLibraryTrack = (track: Track, node: LibraryNode) => {
    rememberLibrarySelection({ kind: 'track', nodeId: node.id, trackId: track.id });
    if (onSelectLibraryTrack) onSelectLibraryTrack(track, node);
    else onSelectNode(node);
    onClose();
  };

  const selectDiscoverItem = (item: DiscoverItem) => {
    rememberDiscoverSelection(item);
    onSelectDiscoverItem?.(item);
    onClose();
  };

  // Discover items flattened for navigation
  const discoverItems: DiscoverItem[] = showingRecents ? recentDiscover : [
    ...discoverResults.artists.slice(0, 4).map(
      a =>
        ({
          kind: 'discover-artist',
          id: a.id,
          name: a.name,
          thumb: a.thumb,
          nbAlbum: a.nb_album,
        } as const)
    ),
    ...discoverResults.albums.slice(0, 6).map(
      al =>
        ({
          kind: 'discover-album',
          id: al.id,
          title: al.title,
          artist: al.artist,
          year: al.year,
          thumb: al.thumb,
          trackCount: al.track_count,
        } as const)
    ),
    ...discoverResults.tracks.slice(0, 8).map(
      tr =>
        ({
          kind: 'discover-track',
          id: tr.id,
          title: tr.title,
          artist: tr.artist,
          album: tr.album,
          duration: tr.duration,
          cover: tr.cover,
          preview: tr.preview,
          isrc: tr.isrc,
          year: tr.year,
          albumId: tr.albumId,
          artistId: tr.artistId,
        } as const)
    ),
  ];

  highlightedDiscover.current = isCommandMode ? undefined : discoverItems[selectedIndex];

  const peopleItems: PersonSummary[] = q ? people : suggestedPeople || [];
  const selectPerson = (person: PersonSummary, e?: NewTabEvent) => {
    if (e && wantsNewTab(e) && onOpenProfileInNewTab) {
      const switchTo = e.shiftKey;
      onOpenProfileInNewTab(person.username, switchTo);
      if (switchTo) onClose();
      return;
    }
    openProfile(person.username);
    onClose();
  };
  const switchMode = (next: PaletteMode) => {
    setMode(next);
    if (isCommandMode) setQuery('');
    setSelectedIndex(0);
    inputRef.current?.focus();
  };

  const totalItemsCount =
    isCommandMode || mode === 'library' ? libraryItems.length : mode === 'profiles' ? peopleItems.length : discoverItems.length;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === '1') {
      e.preventDefault();
      setMode('library');
      setSelectedIndex(0);
      return;
    }
    if (!disableDiscovery && (e.metaKey || e.ctrlKey) && e.key === '2') {
      e.preventDefault();
      setMode('discover');
      setSelectedIndex(0);
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === '3') {
      e.preventDefault();
      setMode('profiles');
      setSelectedIndex(0);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      if (!isCommandMode) {
        const step = e.shiftKey ? -1 : 1;
        setMode(prev => modes[(modes.indexOf(prev) + step + modes.length) % modes.length] ?? 'library');
        setSelectedIndex(0);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (totalItemsCount > 0) {
        setSelectedIndex(prev => (prev + 1 < totalItemsCount ? prev + 1 : 0));
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (totalItemsCount > 0) {
        setSelectedIndex(prev => (prev - 1 >= 0 ? prev - 1 : totalItemsCount - 1));
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (isCommandMode || mode === 'library') {
        if (arlMatch && arlMatch[1]) {
          onLinkArl?.(arlMatch[1].trim());
          onClose();
          return;
        }
        const selected = libraryItems[selectedIndex];
        if (selected) {
          if (selected.kind === 'command') {
            selected.onSelect();
          } else if (selected.kind === 'track') {
            selectLibraryTrack(selected.track, selected.node);
          } else {
            selectLibraryNode(selected.node, e);
          }
        }
      } else if (mode === 'profiles') {
        const selected = peopleItems[selectedIndex];
        if (selected) selectPerson(selected, e);
      } else {
        const selected = discoverItems[selectedIndex];
        if (selected) selectDiscoverItem(selected);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <>
      <div
        className="ov on command-palette-overlay"
        onClick={onClose}
        style={{ zIndex: 10000 }}
      />
      <div
        className="dlg on command-palette-dialog"
        role="dialog"
        aria-label="Music Search & Command Palette"
        style={{ zIndex: 10001, maxWidth: 660 }}
      >
        {/* Switcher Mode Tabs (Library vs Discover) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 10,
            paddingBottom: 8,
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className={`switcher-tab-btn ${mode === 'library' && !isCommandMode ? 'is-active' : ''}`}
              onClick={() => {
                setMode('library');
                if (isCommandMode) setQuery('');
                setSelectedIndex(0);
                inputRef.current?.focus();
              }}
              style={{
                background: mode === 'library' && !isCommandMode ? 'rgba(255, 255, 255, 0.12)' : 'transparent',
                color: mode === 'library' && !isCommandMode ? '#fff' : 'var(--mu)',
                border: mode === 'library' && !isCommandMode ? '1px solid rgba(255, 255, 255, 0.22)' : '1px solid transparent',
                borderRadius: 6,
                padding: '4px 10px',
                fontSize: 12,
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
            >
              <Folder size={13} style={{ color: mode === 'library' && !isCommandMode ? '#38bdf8' : 'inherit' }} />
              <span>Library</span>
              <span
                className="switcher-kbd"
                style={{
                  fontSize: 10,
                  opacity: 0.65,
                  background: 'rgba(255,255,255,0.08)',
                  padding: '1px 5px',
                  borderRadius: 3,
                  marginLeft: 2,
                }}
              >
                {mod('⌘1')}
              </span>
            </button>

            {!disableDiscovery && (
              <button
                type="button"
                className={`switcher-tab-btn ${mode === 'discover' && !isCommandMode ? 'is-active' : ''}`}
                onClick={() => {
                  setMode('discover');
                  if (isCommandMode) setQuery('');
                  setSelectedIndex(0);
                  inputRef.current?.focus();
                }}
                style={{
                  background: mode === 'discover' && !isCommandMode ? 'rgba(99, 102, 241, 0.25)' : 'transparent',
                  color: mode === 'discover' && !isCommandMode ? '#c7d2fe' : 'var(--mu)',
                  border: mode === 'discover' && !isCommandMode ? '1px solid rgba(99, 102, 241, 0.45)' : '1px solid transparent',
                  borderRadius: 6,
                  padding: '4px 10px',
                  fontSize: 12,
                  fontWeight: 600,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                <Compass size={13} style={{ color: mode === 'discover' && !isCommandMode ? '#818cf8' : 'inherit' }} />
                <span>Discover</span>
                <span
                className="switcher-kbd"
                  style={{
                    fontSize: 10,
                    opacity: 0.65,
                    background: 'rgba(255,255,255,0.08)',
                    padding: '1px 5px',
                    borderRadius: 3,
                    marginLeft: 2,
                  }}
                >
                  {mod('⌘2')}
                </span>
              </button>
            )}

            <button
              type="button"
              className={`switcher-tab-btn ${mode === 'profiles' && !isCommandMode ? 'is-active' : ''}`}
              onClick={() => switchMode('profiles')}
              style={{
                background: mode === 'profiles' && !isCommandMode ? `color-mix(in srgb, ${profileAccent} 20%, transparent)` : 'transparent',
                color: mode === 'profiles' && !isCommandMode ? '#fff' : 'var(--mu)',
                border:
                  mode === 'profiles' && !isCommandMode
                    ? `1px solid color-mix(in srgb, ${profileAccent} 45%, transparent)`
                    : '1px solid transparent',
                borderRadius: 6,
                padding: '4px 10px',
                fontSize: 12,
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
            >
              <User size={13} style={{ color: mode === 'profiles' && !isCommandMode ? profileAccent : 'inherit' }} />
              <span>Profiles</span>
              <span
                className="switcher-kbd"
                style={{
                  fontSize: 10,
                  opacity: 0.65,
                  background: 'rgba(255,255,255,0.08)',
                  padding: '1px 5px',
                  borderRadius: 3,
                  marginLeft: 2,
                }}
              >
                {mod('⌘3')}
              </span>
            </button>
          </div>
        </div>

        {/* Input Field */}
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <input
            ref={inputRef}
            type="text"
            placeholder={
              isCommandMode
                ? 'Type a command (e.g. >rate, >profile, >fs darl <ARL>)...'
                : mode === 'library'
                  ? 'Search your crates, artists, albums, or tracks...'
                  : mode === 'profiles'
                    ? 'Search people by name or @username...'
                    : 'Search unindexed artists, albums, or tracks (Deezer catalog)...'
            }
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            autoComplete="off"
            style={{
              paddingRight: isSearching ? 34 : 12,
            }}
          />
          {isSearching && (
            <div
              style={{
                position: 'absolute',
                right: 12,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: mode === 'profiles' ? profileAccent : '#818cf8',
              }}
            >
              <Loader2 size={16} className="animate-spin" />
            </div>
          )}
        </div>

        {/* Plain command hint under the search bar */}
        <div className="palette-hint">
          {isCommandMode ? (
            <>
              <span>Commands</span>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSelectedIndex(0);
                  inputRef.current?.focus();
                }}
              >
                Back to music search
              </button>
            </>
          ) : (
            <span>Type &gt; for commands</span>
          )}
        </div>

        {/* Results List */}
        <div
          ref={resultsRef}
          style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 2, maxHeight: '58vh', overflowY: 'auto' }}
        >
          {recentCount > 0 && (
            <div className="palette-section-head">
              <span>Recent</span>
              <button type="button" onClick={handleClearRecents}>Clear</button>
            </div>
          )}
          {isCommandMode || mode === 'library' ? (
            libraryItems.length === 0 ? (
              <div style={{ color: 'var(--mu)', padding: '16px 8px', fontSize: 13, textAlign: 'center' }}>
                {isCommandMode
                  ? `No commands match "${cmdRaw}"`
                  : `No music matches "${query}"`}
              </div>
            ) : (
              libraryItems.map((item, idx) => {
                if (item.kind === 'command') {
                  return (
                    <div
                      key={item.id}
                      data-selected={idx === selectedIndex}
                      className={`cl ${idx === selectedIndex ? 'on' : ''}`}
                      onClick={() => item.onSelect()}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      style={{
                        borderLeft: idx === selectedIndex ? '3px solid #10b981' : '3px solid transparent',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            width: 26,
                            height: 26,
                            borderRadius: 6,
                            background: 'rgba(255, 255, 255, 0.08)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          {item.icon}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, overflow: 'hidden' }}>
                          <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#f4f4f5' }}>
                            {item.title}
                          </span>
                          <span style={{ color: 'var(--mu)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {item.subtitle}
                          </span>
                        </div>
                      </div>
                      {item.badge && (
                        <span
                          className="ty"
                          style={{
                            background: 'rgba(16, 185, 129, 0.15)',
                            color: '#34d399',
                            border: '1px solid rgba(16, 185, 129, 0.25)',
                            padding: '1px 6px',
                            borderRadius: 4,
                            fontSize: 10,
                            fontWeight: 600,
                          }}
                        >
                          {item.badge}
                        </span>
                      )}
                    </div>
                  );
                }

                if (item.kind === 'track') {
                  const t = item.track;
                  const parentNode = item.node;
                  return (
                    <div
                      key={`track-lib-${parentNode.id}-${t.id}`}
                      data-selected={idx === selectedIndex}
                      className={`cl ${idx === selectedIndex ? 'on' : ''}`}
                      onClick={() => selectLibraryTrack(t, parentNode)}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      style={{
                        borderLeft: idx === selectedIndex ? '3px solid #38bdf8' : '3px solid transparent',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                        <CoverArt
                          heal={trackArtNeed(t)}
                          src={t.cover_url || parentNode.cover_url}
                          alt={t.t}
                          size={26}
                          type="album"
                          seed={t.al || t.t}
                          rounded={4}
                        />
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, overflow: 'hidden' }}>
                          <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#f4f4f5' }}>
                            {t.t}
                          </span>
                          <span style={{ color: 'var(--mu)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {[t.a, t.al, t.len ? fmtTrackDuration(t.len) : ''].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                      </div>
                      <span className="ty" title={`In ${parentNode.name}`}>
                        {parentNode.name}
                      </span>
                    </div>
                  );
                }

                const n = item.node;
                const path = findNodePath(allTreeNodes, n.id);
                const pathString = path ? path.map(p => p.name).join(' / ') : n.name;
                return (
                  <React.Fragment key={n.id}>
                  {recentCount > 0 && idx === recentCount && (
                    <div className="palette-section-head"><span>Library</span></div>
                  )}
                  <div
                    data-selected={idx === selectedIndex}
                    className={`cl ${idx === selectedIndex ? 'on' : ''}`}
                    onClick={e => selectLibraryNode(n, e)}
                    onAuxClick={e => {
                      if (e.button === 1) {
                        e.preventDefault();
                        selectLibraryNode(n, e);
                      }
                    }}
                    onMouseEnter={() => setSelectedIndex(idx)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                      <CoverArt
                        heal={nodeArtNeed(n)}
                        src={n.cover_url || n.tracks?.[0]?.cover_url}
                        alt={n.name}
                        size={26}
                        type={n.type === 'Artist' ? 'artist' : n.type === 'Playlist' ? 'playlist' : n.type === 'Folder' ? 'folder' : 'album'}
                        seed={n.name}
                        rounded={n.type === 'Artist' ? 'full' : 4}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, overflow: 'hidden' }}>
                        <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{n.name}</span>
                        <span style={{ color: 'var(--mu)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{pathString}</span>
                      </div>
                    </div>
                    <span className="ty">{n.type}</span>
                  </div>
                  </React.Fragment>
                );
              })
            )
          ) : mode === 'profiles' ? (
            <>
              {peopleError ? (
                <div role="alert" style={{ color: 'var(--mu)', padding: '16px 8px', fontSize: 13, textAlign: 'center' }}>
                  {peopleError}
                </div>
              ) : peopleItems.length === 0 && !isSearching ? (
                <div style={{ color: 'var(--mu)', padding: '16px 8px', fontSize: 13, textAlign: 'center' }}>
                  {q ? `No one matches "${query.trim()}"` : 'No one else is on Yama yet. Share your profile link to invite friends.'}
                </div>
              ) : (
                <>
                  {!q && peopleItems.length > 0 && (
                    <div className="palette-section-head">
                      <span>People on Yama</span>
                    </div>
                  )}
                  {peopleItems.map((person, idx) => {
                    const isSelected = idx === selectedIndex;
                    const r = person.relation;
                    const badge = r.friends ? 'Friend' : r.followedBy ? 'Follows you' : r.following ? 'Following' : '';
                    return (
                      <a
                        key={person.username}
                        href={`/${person.username}`}
                        data-selected={isSelected}
                        className={`cl ${isSelected ? 'on' : ''}`}
                        onClick={e => {
                          if (onOpenProfileInNewTab && (e.metaKey || e.ctrlKey)) {
                            e.preventDefault();
                            selectPerson(person, e);
                            return;
                          }
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault();
                          selectPerson(person);
                        }}
                        onAuxClick={e => {
                          if (e.button === 1 && onOpenProfileInNewTab) {
                            e.preventDefault();
                            selectPerson(person, e);
                          }
                        }}
                        onMouseEnter={() => setSelectedIndex(idx)}
                        style={{
                          borderLeft: isSelected ? `3px solid ${profileAccent}` : '3px solid transparent',
                          textDecoration: 'none',
                          color: 'inherit',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                          <CoverArt src={person.avatarUrl || null} alt={person.displayName} size={28} type="artist" seed={person.username} rounded="full" />
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, overflow: 'hidden' }}>
                            <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#f4f4f5' }}>
                              {person.displayName}
                            </span>
                            <span style={{ color: 'var(--mu)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              @{person.username}
                              {person.bio ? ` · ${person.bio}` : ''}
                            </span>
                          </div>
                        </div>
                        {badge && <span className="ty">{badge}</span>}
                      </a>
                    );
                  })}
                </>
              )}
            </>
          ) : showingRecents && discoverItems.length === 0 ? (
            <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--mu)' }}>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: '50%',
                  background: 'rgba(99, 102, 241, 0.15)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 12px',
                  color: '#818cf8',
                }}
              >
                <Compass size={22} />
              </div>
              <div style={{ fontWeight: 600, fontSize: 14, color: '#f4f4f5', marginBottom: 6 }}>
                Discover Unindexed Music
              </div>
              <p style={{ fontSize: 12, margin: '0 auto 16px', maxWidth: 440, lineHeight: 1.5, color: '#a1a1aa' }}>
                Search worldwide artists, albums, or tracks across the global Deezer catalog.
                View and play them in your list UI just like your own library items.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
                {['Daft Punk', 'Aphex Twin', 'Radiohead', 'Miles Davis', 'Burial'].map(artist => (
                  <button
                    key={artist}
                    type="button"
                    onClick={() => {
                      setQuery(artist);
                      inputRef.current?.focus();
                    }}
                    style={{
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '1px solid rgba(255, 255, 255, 0.1)',
                      borderRadius: 20,
                      padding: '3px 10px',
                      fontSize: 11,
                      color: '#d4d4d8',
                      cursor: 'pointer',
                    }}
                  >
                    {artist}
                  </button>
                ))}
              </div>
            </div>
          ) : discoverItems.length === 0 && !isSearching ? (
            <div style={{ color: 'var(--mu)', padding: '24px 12px', fontSize: 13, textAlign: 'center' }}>
              No artists, albums, or tracks found for &ldquo;{query}&rdquo; in the Deezer catalog.
            </div>
          ) : (
            discoverItems.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              if (item.kind === 'discover-artist') {
                return (
                  <div
                    key={`artist-${item.id}`}
                    data-selected={isSelected}
                    className={`cl ${isSelected ? 'on' : ''}`}
                    onClick={() => selectDiscoverItem(item)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    style={{
                      borderLeft: isSelected ? '3px solid #818cf8' : '3px solid transparent',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                      <CoverArt
                        src={item.thumb}
                        alt={item.name}
                        size={28}
                        type="artist"
                        seed={item.name}
                        rounded="full"
                        heal={{ kind: 'artist', artist: item.name }}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, overflow: 'hidden' }}>
                        <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#f4f4f5' }}>
                          {item.name}
                        </span>
                        <span style={{ color: 'var(--mu)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          Artist {item.nbAlbum ? `· ${item.nbAlbum} releases` : ''}
                        </span>
                      </div>
                    </div>
                    <span
                      className="ty"
                      style={{
                        background: 'rgba(99, 102, 241, 0.15)',
                        color: '#a5b4fc',
                        border: '1px solid rgba(99, 102, 241, 0.3)',
                        padding: '1px 6px',
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 600,
                      }}
                    >
                      Artist
                    </span>
                  </div>
                );
              }

              if (item.kind === 'discover-album') {
                return (
                  <div
                    key={`album-${item.id}`}
                    data-selected={isSelected}
                    className={`cl ${isSelected ? 'on' : ''}`}
                    onClick={() => selectDiscoverItem(item)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    style={{
                      borderLeft: isSelected ? '3px solid #38bdf8' : '3px solid transparent',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                      <CoverArt
                        src={item.thumb}
                        alt={item.title}
                        size={28}
                        type="album"
                        seed={item.title}
                        rounded={4}
                        heal={item.artist ? { kind: 'album', artist: item.artist, album: item.title } : null}
                      />
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, overflow: 'hidden' }}>
                        <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#f4f4f5' }}>
                          {item.title}
                        </span>
                        <span style={{ color: 'var(--mu)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.artist} {item.year ? `· ${item.year}` : ''} {item.trackCount ? `· ${item.trackCount} tracks` : ''}
                        </span>
                      </div>
                    </div>
                    <span
                      className="ty"
                      style={{
                        background: 'rgba(56, 189, 248, 0.15)',
                        color: '#38bdf8',
                        border: '1px solid rgba(56, 189, 248, 0.3)',
                        padding: '1px 6px',
                        borderRadius: 4,
                        fontSize: 10,
                        fontWeight: 600,
                      }}
                    >
                      Album
                    </span>
                  </div>
                );
              }

              return (
                <div
                  key={`track-${item.id}`}
                  data-selected={isSelected}
                  className={`cl ${isSelected ? 'on' : ''}`}
                  onClick={() => selectDiscoverItem(item)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  style={{
                    borderLeft: isSelected ? '3px solid #10b981' : '3px solid transparent',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                    <CoverArt
                      src={item.cover}
                      alt={item.title}
                      size={28}
                      type="album"
                      seed={item.album || item.title}
                      rounded={4}
                      heal={item.artist && item.album ? { kind: 'album', artist: item.artist, album: item.album } : null}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, overflow: 'hidden' }}>
                      <span style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#f4f4f5' }}>
                        {item.title}
                      </span>
                      <span style={{ color: 'var(--mu)', fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.artist} · {item.album} · {fmtTrackDuration(item.duration)}
                      </span>
                    </div>
                  </div>
                  <span
                    className="ty"
                    style={{
                      background: 'rgba(16, 185, 129, 0.15)',
                      color: '#34d399',
                      border: '1px solid rgba(16, 185, 129, 0.25)',
                      padding: '1px 6px',
                      borderRadius: 4,
                      fontSize: 10,
                      fontWeight: 600,
                    }}
                  >
                    Track
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </>
  );
};
