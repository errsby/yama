/**
 * Music Search: the right-side slider opened with A / S or Ctrl/⌘ I ("Add music"). One big search field,
 * the crate results go into right under it, then tracks, albums and artists as boxless groups. Everything
 * the old sidebar did still works: streaming hybrid search, filters (with Vinyl / Digital when there are
 * any), 30s previews, album versions and tracklists, adding tracks, importing releases, artist crates,
 * drag and drop into the library, the Discogs token prompt, resizing and the slide in / out.
 *
 * New: groups show a few results in "All" with "See all", a key guide, Shift+Enter for previews and
 * tracklists, Alt+number for filters, Ctrl/⌘ D for the destination, recent searches and recent crates,
 * skeleton rows while searching, and an "Added … · Undo" bar (tracks and artist crates can be undone).
 * Search itself is unchanged: the same server search, local first, Deezer only when the server needs it.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { History, Loader2, Search, Sparkles, X } from 'lucide-react';
import type { GroupedAlbum, LibraryNode, ReleaseVersion, UnifiedArtistSummary, UnifiedTrackSummary } from '../../types';
import {
  deleteNode,
  deleteTrack,
  fetchDiscogsStatus,
  fetchReleaseTracklist,
  importArtistContainer,
  importSingleTrack,
  importUniversalRelease,
  saveDiscogsToken,
  searchHybrid,
  streamHybridSearch,
} from '../../api';
import { findNodePath, getAllNodes, groupRawReleases } from '../../utils';
import { ErrorBoundary } from '../ErrorBoundary';
import { DestinationPicker } from './DestinationPicker';
import { AddedToast, AlbumRow, ArtistRow, SkeletonRows, TrackRow, Tracklist, type AddState } from './Rows';
import {
  albumKey,
  albumVersions,
  buildDestinations,
  destinationName,
  filterAlbums,
  filterArtists,
  filterTracks,
  groupSlice,
  isDigitalAlbum,
  isVinylAlbum,
  moveIndex,
  pushRecent,
  isRootDestination,
  ROOT_DEST_ID,
  selectableItems,
  type FilterCategory,
} from './logic';
import './musicSearch.css';

export interface MusicSearchSidebarProps {
  isOpen: boolean;
  onClose: () => void;
  currentNode: LibraryNode | null;
  allTreeNodes: LibraryNode[];
  onImportSuccess: (destNodeId: string) => void;
  initialQuery?: string;
  initialTargetNodeId?: string;
  lockFloatingElements?: boolean;
  /** The widest the sidebar may be next to the page and a docked library. */
  maxWidth?: number;
  onWidthChange?: (width: number) => void;
  disableMusicPreviews?: boolean;
}

const WIDTH_KEY = 'fmsort_music_search_sidebar_width';
const RECENT_SEARCH_KEY = 'yama_music_search_recent';
const RECENT_DEST_KEY = 'yama_music_search_recent_dest';
const TOAST_MS = 6000;

const readList = (key: string): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
  } catch {
    return [];
  }
};
const writeList = (key: string, list: string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {}
};

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
const MOD = isMac ? '⌘' : 'Ctrl';

type Toast = { id: number; text: string; undo?: (() => Promise<void>) | null };

export const MusicSearchSidebar: React.FC<MusicSearchSidebarProps> = ({
  isOpen,
  onClose,
  currentNode,
  allTreeNodes,
  onImportSuccess,
  initialQuery,
  initialTargetNodeId,
  lockFloatingElements = false,
  maxWidth = 800,
  onWidthChange,
  disableMusicPreviews = false,
}) => {
  // ---------------------------------------------------------------- search state
  const [query, setQuery] = useState('');
  const [artistResults, setArtistResults] = useState<UnifiedArtistSummary[]>([]);
  const [albumResults, setAlbumResults] = useState<GroupedAlbum[]>([]);
  const [trackResults, setTrackResults] = useState<UnifiedTrackSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [discogsLoading, setDiscogsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchNonce, setSearchNonce] = useState(0);
  const [activeFilter, setActiveFilter] = useState<FilterCategory>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [selectedVersions, setSelectedVersions] = useState<Record<string, number>>({});

  // Discogs token prompt (shown when the server says one is needed)
  const [hasDiscogsToken, setHasDiscogsToken] = useState<boolean | null>(null);
  const [isEditingToken, setIsEditingToken] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [savingToken, setSavingToken] = useState(false);

  // Previews
  const [playingTrackId, setPlayingTrackId] = useState<string | number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  // Album tracklists
  const [expandedAlbumId, setExpandedAlbumId] = useState<string | null>(null);
  const [albumTracklists, setAlbumTracklists] = useState<Record<string, UnifiedTrackSummary[]>>({});
  const [loadingTracklistId, setLoadingTracklistId] = useState<string | null>(null);
  const [tracklistErrors, setTracklistErrors] = useState<Set<string>>(new Set());

  // Adding
  const [targetNodeId, setTargetNodeId] = useState<string>('');
  /** A track added while aimed at the library root: it waits for a crate to be picked, then goes in there */
  const [pendingTrack, setPendingTrack] = useState<UnifiedTrackSummary | null>(null);
  const [destOpen, setDestOpen] = useState(false);
  const [importingKey, setImportingKey] = useState<string | null>(null);
  const [addedTracks, setAddedTracks] = useState<Set<string | number>>(new Set());
  const [addedArtists, setAddedArtists] = useState<Set<string>>(new Set());
  const [importedAlbums, setImportedAlbums] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<Toast | null>(null);
  const [undoing, setUndoing] = useState(false);
  const toastTimer = useRef<number | null>(null);

  const [recentSearches, setRecentSearches] = useState<string[]>(() => readList(RECENT_SEARCH_KEY));
  const [recentDests, setRecentDests] = useState<string[]>(() => readList(RECENT_DEST_KEY));

  // ---------------------------------------------------------------- width, slide and close
  const [preferredWidth, setPreferredWidth] = useState<number>(() => {
    try {
      const val = parseInt(localStorage.getItem(WIDTH_KEY) || '', 10);
      if (!isNaN(val) && val >= 300) return val;
    } catch {}
    return 440;
  });
  // A phone gets the full width; otherwise the preferred width as far as there is room
  const sidebarWidth = maxWidth === window.innerWidth ? maxWidth : Math.min(preferredWidth, maxWidth);
  const isSheet = maxWidth === window.innerWidth;

  useLayoutEffect(() => {
    onWidthChange?.(sidebarWidth);
  }, [sidebarWidth, onWidthChange]);

  const [isInteracting, setIsInteracting] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isSlideInActive, setIsSlideInActive] = useState(true);
  const isResizingRef = useRef(false);

  useEffect(() => {
    const t = window.setTimeout(() => setIsSlideInActive(false), 280);
    return () => window.clearTimeout(t);
  }, []);

  const handleClose = useCallback(() => {
    if (isClosing) return;
    setIsClosing(true);
    window.setTimeout(() => {
      setIsClosing(false);
      onClose();
    }, 220);
  }, [isClosing, onClose]);

  const sidebarRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const debounceTimer = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_KEY, String(preferredWidth));
      localStorage.removeItem('fmsort_music_search_pinned');
    } catch {}
  }, [preferredWidth]);

  // A click outside closes it, except on the controls that open it and the docked library
  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (sidebarRef.current?.contains(target)) return;
      const el = target as HTMLElement;
      if (
        el?.closest?.('.ms-dest-pop') ||
        el?.closest?.('.add-music-trigger') ||
        el?.closest?.('.header-add-music-container') ||
        el?.closest?.('.header-add-music-btn') ||
        el?.closest?.('.add-music-option') ||
        el?.closest?.('[data-search-trigger]') ||
        el?.closest?.('.docked-library-sidebar') ||
        el?.closest?.('.dlg') ||
        el?.closest?.('.ov')
      )
        return;
      handleClose();
    };
    const t = window.setTimeout(() => document.addEventListener('mousedown', onDown), 100);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('mousedown', onDown);
    };
  }, [isOpen, handleClose]);

  // Drag the left edge to resize
  const handleResizeStart = (e: React.MouseEvent) => {
    if (lockFloatingElements || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = sidebarWidth;
    let latest = startW;
    isResizingRef.current = true;
    setIsInteracting(true);
    setDestOpen(false);
    const onMove = (ev: MouseEvent) => {
      ev.preventDefault();
      latest = Math.max(300, Math.min(maxWidth, startW + (startX - ev.clientX)));
      setPreferredWidth(Math.round(latest));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      try {
        localStorage.setItem(WIDTH_KEY, String(Math.round(latest)));
      } catch {}
      window.setTimeout(() => {
        isResizingRef.current = false;
        setIsInteracting(false);
      }, 50);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // ---------------------------------------------------------------- destinations
  const allContainers = useMemo(() => {
    try {
      return getAllNodes(allTreeNodes || []);
    } catch {
      return [];
    }
  }, [allTreeNodes]);
  const destinations = useMemo(() => buildDestinations(allContainers, id => findNodePath(allTreeNodes, id)), [allContainers, allTreeNodes]);
  const destName = destinationName(targetNodeId, destinations);

  const rememberDest = (id: string) => {
    setRecentDests(prev => {
      const next = pushRecent(prev, id, 5);
      writeList(RECENT_DEST_KEY, next);
      return next;
    });
  };
  const rememberSearch = useCallback((q: string) => {
    setRecentSearches(prev => {
      const next = pushRecent(prev, q.trim(), 6);
      writeList(RECENT_SEARCH_KEY, next);
      return next;
    });
  }, []);

  const checkTokenStatus = async () => {
    try {
      const status = await fetchDiscogsStatus();
      setHasDiscogsToken(Boolean(status?.hasToken));
    } catch {
      setHasDiscogsToken(false);
    }
  };

  // ---------------------------------------------------------------- open / reset
  // Only when it opens (or is reopened with a new query or crate). Adding reloads the library tree, and
  // that must not wipe the search, the "Added" bar or what was just added.
  useEffect(() => {
    if (isOpen) {
      setIsClosing(false);
      setTargetNodeId(initialTargetNodeId || currentNode?.id || allTreeNodes?.[0]?.id || allContainers[0]?.id || ROOT_DEST_ID);
      setDestOpen(false);
      setPendingTrack(null);
      setQuery(initialQuery || '');
      setArtistResults([]);
      setAlbumResults([]);
      setTrackResults([]);
      setSelectedVersions({});
      setActiveFilter('all');
      setSelectedIndex(0);
      setAddedArtists(new Set());
      setAddedTracks(new Set());
      setImportedAlbums(new Set());
      setExpandedAlbumId(null);
      setAlbumTracklists({});
      setError(null);
      setToast(null);
      checkTokenStatus();
      const t = window.setTimeout(() => {
        const el = inputRef.current;
        if (!el) return;
        el.focus();
        if (initialQuery) el.setSelectionRange(el.value.length, el.value.length);
      }, 230);
      return () => window.clearTimeout(t);
    }
    audioRef.current?.pause();
    setPlayingTrackId(null);
    setDestOpen(false);
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialQuery, initialTargetNodeId]);

  useEffect(
    () => () => {
      audioRef.current?.pause();
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    []
  );

  // ---------------------------------------------------------------- live search (120ms debounce, streamed)
  useEffect(() => {
    if (!isOpen) return;
    if (debounceTimer.current !== null) window.clearTimeout(debounceTimer.current);
    abortRef.current?.abort();
    abortRef.current = null;

    const trimmed = query.trim();
    if (!trimmed) {
      setArtistResults([]);
      setAlbumResults([]);
      setTrackResults([]);
      setSelectedVersions({});
      setLoading(false);
      setDiscogsLoading(false);
      setError(null);
      audioRef.current?.pause();
      setPlayingTrackId(null);
      return;
    }

    setLoading(true);
    setError(null);
    debounceTimer.current = window.setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        await streamHybridSearch(
          trimmed,
          res => {
            if (!res) return;
            setArtistResults(res.artists || []);
            if (Array.isArray(res.tracks)) setTrackResults(res.tracks);
            if (Array.isArray(res.albums) && res.albums.length > 0) setAlbumResults(res.albums);
            else if (Array.isArray(res.releases)) setAlbumResults(groupRawReleases(res.releases));
            else setAlbumResults([]);
            if (typeof res.discogsConfigured === 'boolean') setHasDiscogsToken(res.discogsConfigured);
            setLoading(false);
            setDiscogsLoading(Boolean(res.discogsLoading));
          },
          controller.signal
        );
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        if (err?.message === 'NO_TOKEN') {
          setHasDiscogsToken(false);
          setIsEditingToken(true);
        } else {
          setError(err?.message || 'Search failed');
        }
        setLoading(false);
      }
    }, 120);

    return () => {
      if (debounceTimer.current !== null) window.clearTimeout(debounceTimer.current);
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [query, isOpen, searchNonce]);

  // A search you stayed on is remembered
  useEffect(() => {
    const q = query.trim();
    if (!q || loading || (trackResults.length === 0 && albumResults.length === 0 && artistResults.length === 0)) return;
    const t = window.setTimeout(() => rememberSearch(q), 1500);
    return () => window.clearTimeout(t);
  }, [query, loading, trackResults.length, albumResults.length, artistResults.length, rememberSearch]);

  // ---------------------------------------------------------------- what is shown
  const tracks = useMemo(() => filterTracks(trackResults, activeFilter), [trackResults, activeFilter]);
  const albums = useMemo(() => filterAlbums(albumResults, activeFilter), [albumResults, activeFilter]);
  const artists = useMemo(() => filterArtists(artistResults, activeFilter), [artistResults, activeFilter]);
  const trackGroup = groupSlice(tracks, activeFilter, 'tracks');
  const albumGroup = groupSlice(albums, activeFilter, 'albums');
  const artistGroup = groupSlice(artists, activeFilter, 'artists');
  const items = useMemo(
    () => selectableItems(trackGroup.shown, albumGroup.shown, artistGroup.shown),
    // The slices are rebuilt each render; their sources are the real inputs
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tracks, albums, artists, activeFilter]
  );
  const vinylCount = useMemo(() => albumResults.filter(isVinylAlbum).length, [albumResults]);
  const digitalCount = useMemo(() => albumResults.filter(isDigitalAlbum).length, [albumResults]);

  const filters: Array<{ id: FilterCategory; label: string; count: number }> = [
    { id: 'all', label: 'All', count: trackResults.length + albumResults.length + artistResults.length },
    { id: 'tracks', label: 'Tracks', count: trackResults.length },
    { id: 'albums', label: 'Albums', count: albumResults.length },
    { id: 'artists', label: 'Artists', count: artistResults.length },
    ...(vinylCount > 0 ? [{ id: 'vinyl' as const, label: 'Vinyl', count: vinylCount }] : []),
    ...(digitalCount > 0 ? [{ id: 'digital' as const, label: 'Digital', count: digitalCount }] : []),
  ];

  const pickFilter = (f: FilterCategory) => {
    setActiveFilter(f);
    setSelectedIndex(0);
    bodyRef.current?.scrollTo({ top: 0 });
  };

  useEffect(() => {
    if (selectedIndex >= items.length) setSelectedIndex(0);
  }, [items.length, selectedIndex]);

  // Keep the keyboard row on screen
  useEffect(() => {
    bodyRef.current?.querySelector('[data-ms-selected]')?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, activeFilter]);

  // ---------------------------------------------------------------- actions
  const showToast = (text: string, undo?: (() => Promise<void>) | null) => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    const id = Date.now();
    setToast({ id, text, undo: undo || null });
    toastTimer.current = window.setTimeout(() => setToast(t => (t?.id === id ? null : t)), TOAST_MS);
  };

  const runUndo = async () => {
    if (!toast?.undo) return;
    setUndoing(true);
    try {
      await toast.undo();
      setToast({ id: Date.now(), text: 'Undone', undo: null });
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), 2500);
    } catch (err: any) {
      setError(err?.message || 'Could not undo that');
    } finally {
      setUndoing(false);
      // The Undo button goes away with the bar: keep the keys working from the search field
      inputRef.current?.focus();
    }
  };

  const togglePreview = (track: UnifiedTrackSummary) => {
    if (disableMusicPreviews || !track.preview) return;
    if (playingTrackId === track.id) {
      audioRef.current?.pause();
      setPlayingTrackId(null);
      return;
    }
    if (!audioRef.current) audioRef.current = new Audio();
    const a = audioRef.current;
    a.pause();
    a.src = track.preview;
    a.onended = () => setPlayingTrackId(null);
    a.onerror = () => setPlayingTrackId(null);
    a.play().catch(e => {
      console.warn('Preview error', e);
      setPlayingTrackId(null);
    });
    setPlayingTrackId(track.id);
  };

  const canPreview = (t: UnifiedTrackSummary) => !disableMusicPreviews && Boolean(t.preview);

  const handleAddTrack = async (track: UnifiedTrackSummary, into: string = targetNodeId) => {
    if (!into || !track || addedTracks.has(track.id)) return;
    // Tracks always go into a crate, never the library root: ask which, then add it there
    if (isRootDestination(into)) {
      if (destinations.length < 2) {
        setError('Make a crate first. Tracks can’t be added straight to the library root.');
        return;
      }
      setPendingTrack(track);
      setDestOpen(true);
      return;
    }
    const dest = into;
    const where = destinationName(dest, destinations);
    setImportingKey(`track-${track.id}`);
    setError(null);
    try {
      const res = await importSingleTrack({
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        duration: track.duration,
        coverUrl: track.cover,
        isrc: track.isrc,
        targetNodeId: dest,
        createAlbumContainer: false, // single tracks go straight into the crate
      });
      setAddedTracks(prev => new Set(prev).add(track.id));
      rememberDest(dest);
      if (query.trim()) rememberSearch(query);
      onImportSuccess(res.destNodeId);
      const createdId = Number(res.track?.id);
      showToast(
        `Added “${track.title}” to ${where}`,
        Number.isFinite(createdId) && createdId > 0
          ? async () => {
              await deleteTrack(createdId);
              setAddedTracks(prev => {
                const next = new Set(prev);
                next.delete(track.id);
                return next;
              });
              onImportSuccess(res.destNodeId);
            }
          : null
      );
    } catch (err: any) {
      setError(err?.message || 'Could not add that track');
    } finally {
      setImportingKey(null);
    }
  };

  const handleImportRelease = async (album: GroupedAlbum, version: ReleaseVersion, key: string) => {
    if (!targetNodeId || !version) return;
    const where = destName;
    setImportingKey(`release-${version.source}-${version.id}`);
    setError(null);
    try {
      const { destNodeId } = await importUniversalRelease(version.source, version.id, targetNodeId, true, version.thumb);
      setImportedAlbums(prev => new Set(prev).add(key));
      rememberDest(targetNodeId);
      if (query.trim()) rememberSearch(query);
      onImportSuccess(destNodeId);
      showToast(`Imported “${album.title || version.title}” into ${where}`);
    } catch (err: any) {
      setError(err?.message || 'Could not import that release');
    } finally {
      setImportingKey(null);
    }
  };

  const handleAddArtist = async (artist: UnifiedArtistSummary) => {
    const name = artist.name || 'Unknown Artist';
    if (!targetNodeId || addedArtists.has(name)) return;
    const where = destName;
    setImportingKey(`artist-${name}`);
    setError(null);
    try {
      const { destNodeId } = await importArtistContainer(name, targetNodeId, artist.thumb);
      setAddedArtists(prev => new Set(prev).add(name));
      rememberDest(targetNodeId);
      onImportSuccess(destNodeId);
      // A new, empty artist crate: undo removes it
      showToast(`Added an artist crate for ${name} to ${where}`, async () => {
        await deleteNode(destNodeId);
        setAddedArtists(prev => {
          const next = new Set(prev);
          next.delete(name);
          return next;
        });
        onImportSuccess(targetNodeId);
      });
    } catch (err: any) {
      setError(err?.message || 'Could not add that artist');
    } finally {
      setImportingKey(null);
    }
  };

  const loadTracklist = async (key: string, version: ReleaseVersion) => {
    setLoadingTracklistId(key);
    setTracklistErrors(prev => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    try {
      const list = await fetchReleaseTracklist(version.source, version.id, { throwOnError: true });
      setAlbumTracklists(prev => ({ ...prev, [key]: list }));
    } catch (err: any) {
      // Not cached, so opening it again (or Retry) tries again
      console.warn('Failed to load tracklist', err?.message);
      setTracklistErrors(prev => new Set(prev).add(key));
    } finally {
      setLoadingTracklistId(null);
    }
  };

  const toggleAlbumTracks = async (key: string, version: ReleaseVersion) => {
    if (expandedAlbumId === key) {
      setExpandedAlbumId(null);
      return;
    }
    setExpandedAlbumId(key);
    if (!albumTracklists[key]) await loadTracklist(key, version);
  };

  const handleSaveToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim()) return;
    setSavingToken(true);
    setError(null);
    try {
      await saveDiscogsToken(tokenInput.trim());
      setHasDiscogsToken(true);
      setIsEditingToken(false);
      setTokenInput('');
      await checkTokenStatus();
      if (query.trim()) {
        setLoading(true);
        const res = await searchHybrid(query.trim());
        setArtistResults(res.artists || []);
        if (res.albums) setAlbumResults(res.albums);
        if (res.tracks) setTrackResults(res.tracks);
        setLoading(false);
      }
    } catch (err: any) {
      setError(err?.message || 'Could not save the token');
    } finally {
      setSavingToken(false);
    }
  };

  const versionsOf = (album: GroupedAlbum, idx: number) => albumVersions(album, idx);
  const versionIndexOf = (key: string, versions: ReleaseVersion[]) => Math.min(Math.max(0, selectedVersions[key] ?? 0), versions.length - 1);
  const albumAddState = (key: string, v: ReleaseVersion): AddState =>
    importingKey === `release-${v.source}-${v.id}` ? 'busy' : importedAlbums.has(key) ? 'done' : 'idle';
  const trackAddState = (t: UnifiedTrackSummary): AddState => (importingKey === `track-${t.id}` ? 'busy' : addedTracks.has(t.id) ? 'done' : 'idle');

  // ---------------------------------------------------------------- keys
  const activate = (shift: boolean) => {
    const item = items[selectedIndex];
    if (!item) return;
    if (item.type === 'track') {
      if (shift) togglePreview(item.data);
      else handleAddTrack(item.data);
    } else if (item.type === 'album') {
      const idx = albums.indexOf(item.data);
      const versions = versionsOf(item.data, idx);
      const v = versions[versionIndexOf(item.id, versions)] || versions[0];
      if (!v) return;
      if (shift) toggleAlbumTracks(item.id, v);
      else if (!importingKey) handleImportRelease(item.data, v, item.id);
    } else if (shift) {
      setQuery(item.data.name);
      pickFilter('albums');
    } else {
      handleAddArtist(item.data);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (destOpen) return; // the picker handles its own keys
    const mod = e.metaKey || e.ctrlKey;
    // Keys this sidebar owns never reach the app's own shortcuts behind it
    const own = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.key === 'Escape') {
      own();
      handleClose();
      return;
    }
    if (mod && !e.altKey && (e.key === 'd' || e.key === 'D')) {
      own();
      setDestOpen(true);
      return;
    }
    if (e.altKey && !mod && /^Digit[1-6]$/.test(e.code)) {
      const f = filters[Number(e.code.slice(5)) - 1];
      own();
      if (f) pickFilter(f.id);
      return;
    }
    // Inside the token form and the version picker, keys are theirs
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'SELECT' || ((e.target as HTMLElement) !== inputRef.current && tag === 'INPUT')) return;
    if (items.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      own();
      setSelectedIndex(i => moveIndex(i, e.key === 'ArrowDown' ? 1 : -1, items.length));
    } else if (e.key === 'Enter' && !mod) {
      own();
      activate(e.shiftKey);
    }
  };

  if (!isOpen) return null;

  const hasQuery = query.trim().length > 0;
  const nothing = hasQuery && !loading && items.length === 0;
  const sel = items[selectedIndex];
  const isSel = (type: string, id: string | number) => sel?.type === type && sel.id === id;
  const indexOf = (type: string, id: string | number) => items.findIndex(i => i.type === type && i.id === id);

  return (
    <aside
      ref={sidebarRef}
      className={`music-search-sidebar ms-sidebar${isSheet ? ' is-sheet' : ''} ${isClosing ? 'slide-out' : isSlideInActive ? 'slide-in' : ''} ${isInteracting ? 'is-interacting' : ''}`}
      role="region"
      aria-label="Music Search Sidebar"
      style={{ width: `${sidebarWidth}px`, '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}
      onKeyDown={handleKeyDown}
    >
      <div className="music-search-sidebar-inner ms-inner" style={{ width: `${sidebarWidth}px`, '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}>
        <ErrorBoundary componentName="Music Search Sidebar">
          <div className="ms-panel">
            {/* Search */}
            <header className="ms-head">
              <div className="ms-head-top">
                <span className="ms-title">Add music</span>
                <button type="button" className="ms-icon-btn ms-close" onClick={handleClose} onMouseDown={e => e.stopPropagation()} title="Close (Esc)" aria-label="Close">
                  <X size={15} />
                </button>
              </div>
              <label className={`ms-search${hasQuery ? ' has-query' : ''}`} onMouseDown={e => e.stopPropagation()}>
                <Search size={16} className="ms-search-icon" />
                <input
                  ref={inputRef}
                  type="text"
                  className="ms-search-input"
                  placeholder="Tracks, albums, artists, ISRC…"
                  value={query}
                  onChange={e => {
                    setQuery(e.target.value);
                    setSelectedIndex(0);
                  }}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Search music"
                  // Focus at once so typing straight after A isn't lost; the timer below re-focuses after the slide
                  autoFocus
                />
                {loading && <Loader2 size={15} className="spin ms-search-spin" />}
                {query && (
                  <button
                    type="button"
                    className="ms-icon-btn"
                    onClick={() => {
                      setQuery('');
                      setSelectedIndex(0);
                      inputRef.current?.focus();
                    }}
                    title="Clear"
                    aria-label="Clear search"
                  >
                    <X size={13} />
                  </button>
                )}
              </label>
              <DestinationPicker
                destinations={pendingTrack ? destinations.filter(d => !isRootDestination(d.id)) : destinations}
                heading={pendingTrack ? `Choose a crate for “${pendingTrack.title}”` : undefined}
                value={targetNodeId}
                valueName={destName}
                recentIds={recentDests}
                open={destOpen}
                onOpenChange={open => {
                  setDestOpen(open);
                  if (!open) setPendingTrack(null);
                  if (!open) window.setTimeout(() => inputRef.current?.focus(), 0);
                }}
                onChange={id => {
                  setTargetNodeId(id);
                  if (pendingTrack) void handleAddTrack(pendingTrack, id);
                }}
              />
              {hasQuery && (
                <nav className="ms-tabs" aria-label="Filter results">
                  {filters.map((f, i) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`ms-tab${activeFilter === f.id ? ' is-on' : ''}`}
                      onClick={() => pickFilter(f.id)}
                      title={`${f.label} (Alt+${i + 1})`}
                      aria-pressed={activeFilter === f.id}
                    >
                      {f.label}
                      {f.count > 0 && <span className="ms-tab-count">{f.count}</span>}
                    </button>
                  ))}
                </nav>
              )}
            </header>

            {/* Notices */}
            {!hasDiscogsToken && isEditingToken && (
              <form className="ms-notice" onSubmit={handleSaveToken}>
                <span className="ms-notice-text">Vinyl and physical results need a Discogs access token.</span>
                <div className="ms-notice-row">
                  <input type="password" placeholder="Paste access token" value={tokenInput} onChange={e => setTokenInput(e.target.value)} aria-label="Discogs access token" />
                  <button type="submit" className="ms-btn is-primary" disabled={savingToken || !tokenInput.trim()}>
                    {savingToken ? 'Saving…' : 'Save'}
                  </button>
                  <button type="button" className="ms-btn" onClick={() => setIsEditingToken(false)}>
                    Not now
                  </button>
                </div>
              </form>
            )}
            {error && (
              <div className="ms-notice is-error" role="alert">
                <span className="ms-notice-text">{error}</span>
                <button
                  type="button"
                  className="ms-btn"
                  onClick={() => {
                    setError(null);
                    setSearchNonce(n => n + 1);
                  }}
                >
                  Retry
                </button>
                <button type="button" className="ms-icon-btn" onClick={() => setError(null)} aria-label="Dismiss">
                  <X size={12} />
                </button>
              </div>
            )}
            {discogsLoading && (
              <div className="ms-progress">
                <Loader2 size={12} className="spin" /> Finding vinyl and physical editions…
              </div>
            )}

            {/* Results */}
            <div ref={bodyRef} className="ms-body custom-fmsort-scrollbar">
              {!hasQuery ? (
                <div className="ms-start">
                  <div className="ms-start-hero">
                    <Sparkles size={18} />
                    <div>
                      <div className="ms-start-title">Find something to add</div>
                      <div className="ms-start-sub">Search by artist, album, track, catalogue number or ISRC. Results go into {destName}.</div>
                    </div>
                  </div>
                  {recentSearches.length > 0 && (
                    <section className="ms-section">
                      <div className="ms-label-row">
                        <span className="ms-label">Recent searches</span>
                        <button
                          type="button"
                          className="ms-link is-quiet"
                          onClick={() => {
                            setRecentSearches([]);
                            writeList(RECENT_SEARCH_KEY, []);
                          }}
                        >
                          Clear
                        </button>
                      </div>
                      <div className="ms-recent">
                        {recentSearches.map(s => (
                          <button
                            key={s}
                            type="button"
                            className="ms-recent-chip"
                            onClick={() => {
                              setQuery(s);
                              inputRef.current?.focus();
                            }}
                          >
                            <History size={11} />
                            {s}
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              ) : loading && items.length === 0 ? (
                <SkeletonRows />
              ) : nothing ? (
                <div className="ms-empty">
                  <div className="ms-empty-title">Nothing found for “{query.trim()}”</div>
                  <div className="ms-empty-sub">
                    {activeFilter !== 'all' ? (
                      <>
                        Nothing in {filters.find(f => f.id === activeFilter)?.label || 'this filter'}.{' '}
                        <button type="button" className="ms-link" onClick={() => pickFilter('all')}>
                          Show all results
                        </button>
                      </>
                    ) : (
                      'Try fewer words, or just the artist and title.'
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {trackGroup.shown.length > 0 && (
                    <section className="ms-section">
                      <div className="ms-label-row">
                        <span className="ms-label">Tracks · {tracks.length}</span>
                        {trackGroup.more > 0 && (
                          <button type="button" className="ms-link is-quiet" onClick={() => pickFilter('tracks')}>
                            See all ›
                          </button>
                        )}
                      </div>
                      {trackGroup.shown.map(t => (
                        <TrackRow
                          key={`t-${t.id}`}
                          track={t}
                          selected={isSel('track', t.id)}
                          playing={playingTrackId === t.id}
                          canPreview={canPreview(t)}
                          addState={trackAddState(t)}
                          destName={destName}
                          onSelect={() => setSelectedIndex(indexOf('track', t.id))}
                          onPreview={() => togglePreview(t)}
                          onAdd={() => handleAddTrack(t)}
                          onSearchArtist={name => {
                            setQuery(name);
                            setSelectedIndex(0);
                          }}
                        />
                      ))}
                    </section>
                  )}

                  {albumGroup.shown.length > 0 && (
                    <section className="ms-section">
                      <div className="ms-label-row">
                        <span className="ms-label">Albums · {albums.length}</span>
                        {albumGroup.more > 0 && (
                          <button type="button" className="ms-link is-quiet" onClick={() => pickFilter('albums')}>
                            See all ›
                          </button>
                        )}
                      </div>
                      {albumGroup.shown.map((album, idx) => {
                        const key = albumKey(album, idx);
                        const versions = versionsOf(album, idx);
                        const vi = versionIndexOf(key, versions);
                        const v = versions[vi] || versions[0]!;
                        return (
                          <AlbumRow
                            key={key}
                            album={album}
                            versions={versions}
                            versionIndex={vi}
                            selected={isSel('album', key)}
                            expanded={expandedAlbumId === key}
                            importState={albumAddState(key, v)}
                            busy={importingKey !== null}
                            destName={destName}
                            onSelect={() => setSelectedIndex(indexOf('album', key))}
                            onVersion={i => setSelectedVersions(prev => ({ ...prev, [key]: i }))}
                            onToggleTracks={() => toggleAlbumTracks(key, v)}
                            onImport={() => handleImportRelease(album, v, key)}
                          >
                            <Tracklist
                              loading={loadingTracklistId === key}
                              failed={tracklistErrors.has(key)}
                              onRetry={() => loadTracklist(key, v)}
                              tracks={albumTracklists[key]}
                              playingId={playingTrackId}
                              canPreview={canPreview}
                              addState={trackAddState}
                              destName={destName}
                              dragFor={t => ({
                                payload: {
                                  trackId: t.id,
                                  title: t.title,
                                  artist: t.artist || album.artist,
                                  album: t.album || album.title,
                                  duration: t.duration,
                                  coverUrl: t.cover || v.thumb || album.thumb,
                                  isrc: t.isrc,
                                },
                                text: `${t.artist || album.artist} - ${t.title}`,
                              })}
                              onPreview={togglePreview}
                              onAdd={t => handleAddTrack({ ...t, artist: t.artist || album.artist, album: t.album || album.title, cover: t.cover || v.thumb || album.thumb })}
                            />
                          </AlbumRow>
                        );
                      })}
                    </section>
                  )}

                  {artistGroup.shown.length > 0 && (
                    <section className="ms-section">
                      <div className="ms-label-row">
                        <span className="ms-label">Artists · {artists.length}</span>
                        {artistGroup.more > 0 && (
                          <button type="button" className="ms-link is-quiet" onClick={() => pickFilter('artists')}>
                            See all ›
                          </button>
                        )}
                      </div>
                      {artistGroup.shown.map((a, i) => {
                        const name = a.name || 'Unknown Artist';
                        return (
                          <ArtistRow
                            key={`a-${name}-${i}`}
                            artist={a}
                            selected={isSel('artist', name)}
                            addState={importingKey === `artist-${name}` ? 'busy' : addedArtists.has(name) ? 'done' : 'idle'}
                            destName={destName}
                            onSelect={() => setSelectedIndex(indexOf('artist', name))}
                            onReleases={() => {
                              setQuery(name);
                              pickFilter('albums');
                            }}
                            onAdd={() => handleAddArtist(a)}
                          />
                        );
                      })}
                    </section>
                  )}
                </>
              )}
            </div>

            {/* Footer: what just happened, or the key guide */}
            <footer className="ms-foot">
              {toast ? (
                <AddedToast key={toast.id} text={toast.text} onUndo={toast.undo ? runUndo : null} undoing={undoing} />
              ) : (
                <div className="ms-keys" aria-label="Keyboard shortcuts">
                  <span>
                    <kbd>↑↓</kbd> move
                  </span>
                  <span>
                    <kbd>↵</kbd> add
                  </span>
                  <span>
                    <kbd>⇧↵</kbd> preview / tracks
                  </span>
                  <span>
                    <kbd>Alt 1–{filters.length}</kbd> filter
                  </span>
                  <span>
                    <kbd>{MOD} D</kbd> destination
                  </span>
                  <span>
                    <kbd>Esc</kbd> close
                  </span>
                </div>
              )}
            </footer>
          </div>
          {!isSheet && (
            <div
              className={`sidebar-dock-resize-handle handle-left ${isResizingRef.current ? 'is-resizing' : ''}`}
              onMouseDown={handleResizeStart}
              title="Drag to resize"
            />
          )}
        </ErrorBoundary>
      </div>
    </aside>
  );
};
