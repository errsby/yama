import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  SYSTEM_RECENTLY_PLAYED_ID,
  SYSTEM_FOLDER_ID,
  getSystemItems,
  isRecentlyPlayedNodeId,
  isSystemNode,
  isReviewableNode,
  LOCAL_PROFILE_NODE_ID,
  isProfileNode,
  type AuthUserInfo,
  type LibraryNode,
  type Track,
  type ColumnDef,
  type ColumnKey,
  type ClipboardState,
  type DeezerSession,
  type RateScale,
  type RateFilter,
  type LocalProfileData,
  type DidYouKnowStats,
  type MediaArchiveSummary,
} from './types';
import {
  fetchTree,
  fetchAuthMe,
  saveAccountProfile,
  saveProfileLayout,
  deleteTracksBatch,
  updateNode,
  deleteNode,
  createNode,
  deleteTrack,
  createTrack,
  updateTrack,
  batchReviewTracks,
  moveTracksBatch,
  enrichTrackIsrc,
  fetchDiscogsArtwork,
  enrichAllIsrcs,
  importUniversalRelease,
  importSingleTrack,
  importArtistContainer,
  importArtistDiscography,
  fetchArtistProfile,
  fetchSettings,
  saveSettings,
  toggleAlbumsCompleted,
  pasteItems,
  linkDeezerArl,
  fetchAccountDeezerSession,
  unlinkAccountDeezer,
  isBrowserDeezerArlExpired,
  fetchDiscoverArtistDetails,
  discoverReleasesWithoutTracks,
  forgetDiscoverCache,
  isLibraryOnServer,
  fetchCatalogAlbumDetails,
  fetchDiscoverAlbumDetails,
  discoverAlbumToNode,
  discoverArtistToNode,
  deduplicateAlbum,
  syncAlbumTracklist,
  searchDiscover,
  syncDeezerRecentlyPlayed,
  clientEnsureSystemItems,
  getCachedMediaNews,
  prefetchMediaNews,
  type SuggestedProject,
  type ArtistProfileData,
} from './api';
import {
  fmtDuration,
  fmtTotalRuntime,
  flattenTracks,
  getAllNodes,
  findNodeById,
  findNodePath,
  isAlbumCompleted,
  getAlbumKeys,
  getDistinctCompletedCount,
} from './utils';

import { HybridSearchModal } from './components/HybridSearchModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CommandPaletteModal, type DiscoverItem, type PaletteMode } from './components/CommandPaletteModal';
import { TrackEditDrawer } from './components/TrackEditDrawer';
import type { ShareTarget } from './components/ShareModal';
import { openShareModal, useShareRequest } from './services/shareStore';
import { NewContainerModal } from './components/NewContainerModal';
import { NewTrackModal } from './components/NewTrackModal';
import { MoveTracksModal } from './components/MoveTracksModal';
import { NodeEditModal } from './components/NodeEditModal';
import { CrateInfoPopover } from './components/CrateInfoPopover';
import { BackupModal } from './components/BackupModal';
import { alertDialog, choiceDialog, confirmDialog, promptDialog } from './components/AppDialog';
import type { AppCustomSettings, SettingsSection } from './components/SettingsPanel';
import { IndexDrawerPages, indexPageParent, indexPageTitle, useIndexData, type IndexPageId } from './components/IndexPages';
import { AsIndexSubpage, closeTopIndexSubpage, getIndexSubpageBelow, leaveIndexSubpage, setIndexContext, useIndexSubpage } from './components/IndexSubpage';
import { AuthModal } from './components/AuthModal';
import { SplashScreen, hasSeenSplash, rememberSplash } from './components/SplashScreen';
import { AccountPanel } from './components/AccountModal';
import { DeleteAccountPage } from './components/DeleteAccountPage';
import { CoverArt, folderArtUrl } from './components/CoverArt';
import { HeaderProfileButton } from './components/HeaderProfileCard';
import { getCratePalette, isCrateArtUrl } from './services/crateArt';
import { isRootDestination } from './services/destinations';
import { usernameFromPath } from './services/usernames';
import { eventFromPath, isLivePath, liveTitle, livePath } from './services/live';
import { OPEN_LIVE_EVENT, openLive, type OpenLiveDetail } from './components/live/liveStore';
import { guardUnsaved, hasUnsavedChanges } from './services/unsavedGuard';
import { EDIT_PROFILE_EVENT, OPEN_PROFILE_EVENT, OPEN_PROFILE_TAB_EVENT, PublicProfilePage, SIGN_IN_EVENT, prefetchPublicProfile, ProfileFriends } from './components/Social';
import { OPEN_REPORT_EVENT, UnreadBadge, WhoCanSeeThis } from './components/SocialSafety';
import { viewerChanged } from './services/viewerCaches';
import { FollowFaces, StandoutCount, standoutFor } from './components/social/SocialPieces';
import { socialScopeFor, usePageSocial } from './components/social/pageSocial';
import { useSocialOn, useSocialOnPages } from './components/social/socialMode';
import { openSendDialog } from './components/social/SendAndInbox';
import { ADD_MUSIC_EVENT, OPEN_MUSIC_EVENT, PLAY_MUSIC_EVENT, type MusicRef } from './components/social/profileNav';
import type { FriendRatingsQuery } from './api';
import {
  EDGE,
  GAP,
  LIBRARY_WIDTH,
  MIN_LIBRARY_HEIGHT,
  NARROW_WIDTH,
  MARGIN,
  clampToArea,
  fitSearchWidth,
  fitsBothSidebars,
  maxDockedLibraryWidth,
  readDrawerSidebar,
  DRAWER_SIDEBAR_KEY,
  INDEX_SIDEBAR_WIDTH_KEY,
  type DrawerSidebarSide,
  placeActions,
  placeDock,
  placeLibrary,
  type Area,
} from './services/drawerLayout';
import { useElementSize, useWindowSize } from './hooks/useElementSize';
import { ContextMenu } from './components/ContextMenu';
import type { ContextMenuState } from './components/ContextMenu';
import {
  generateProfileMarkdown,
  type LocalProfileStats,
} from './components/LocalProfileHeader';
import { ProfileActivity, ProfileTabs, type ProfileTab } from './components/ProfileActivity';
import { ProfileOverview, type OverviewEditor } from './components/ProfileOverview';
import { PageOverview, PageTabs, hasPageTabs, pageTabsFor, type PageTab } from './components/PageOverview';
import { normalizeLayout } from './services/profileLayout';
import { artistReleases, withElsewhere } from './services/pageStats';
import { nodeArtNeed, trackArtNeed } from './services/artHeal';
import { hayMatches, parseSearchQuery, searchHay } from './services/searchText';
import { openReportProblem } from './services/reportProblem';
import { healKey, healedValue, onHealed, reportGap, trackDetailsNeed, useHealVersion, withHealedDetails, type HealNeed } from './services/smartHeal';
import { useSpringSlide } from './hooks/useSpringSlide';
import { useEdgeSwipeBack } from './hooks/useEdgeSwipeBack';
import { FloatingMediaDrawer } from './components/FloatingMediaDrawer';
import {
  OverlayHost,
  type OverlayNotificationItem,
  type OverlayViewportInsets,
} from './components/OverlaySystem';
import { createDidYouKnowNotification } from './components/DidYouKnowToast';
import { DidYouKnowDrawer } from './components/DidYouKnowDrawer';
import { MediaCenterView } from './components/MediaCenterView';
import { MediaArchiveSwitcher } from './components/MediaArchiveSwitcher';
import { generateDidYouKnowFact, type DidYouKnowFact } from './services/didYouKnowService';
import { RatingControl } from './components/RatingControl';
import { ReviewDrawer } from './components/ReviewDrawer';
import { TrackReviewModal } from './components/TrackReviewModal';
import { NotePopover, type NoteSubject } from './components/NotePopover';
import { RateModeMenu } from './components/RateModeMenu';
import {
  collectUsedReviewTags,
  computeContainerReviewStats,
  formatRatingShort,
  fromScaleValue,
  generateReviewMarkdown,
  getRatingTier,
  isRated,
} from './ratingUtils';
import { playerService, type PlayerState } from './services/playerService';
import {
  Search,
  FolderPlus,
  Plus,
  SlidersHorizontal,
  Layers,
  Settings,
  Sparkles,
  Disc,
  Disc3,
  MoreHorizontal,
  MoreVertical,
  Move,
  Folder,
  FolderOpen,
  ExternalLink,
  Check,
  Info,
  Radio,
  Library,
  ArrowLeft,
  ArrowUpRight,
  ArrowDownLeft,
  ChevronDown,
  ChevronUp,
  FileText,
  SquareArrowOutUpRight,
  Send,
  FolderInput,
  Copy,
  Share2,
  Pin,
  Edit3,
  Trash2,
  CheckSquare,
  CheckCircle2,
  X,
  GripHorizontal,
  RotateCcw,
  Play,
  Pause,
  Loader2,
  Compass,
  Ticket,
  Tag,
  Sliders,
  Star,
  Flame,
  MessageSquareText,
  MessageSquarePlus,
  User,
  Newspaper,
  Shuffle,
  ShieldCheck,
  AlertTriangle,
  Link2,
  PinOff,
  CopyPlus,
  ArrowLeftToLine,
  ArrowRightToLine,
  History as HistoryIcon,
  CircleX,
  Users,
  CornerDownLeft,
  PenLine,
  ChevronRight,
} from 'lucide-react';
import { mod, MOD, ALT } from './keyLabels';
import {
  type Workspace,
  MEDIA_PAGE_ID,
  livePageId,
  liveTargetFromPageId,
  profilePageId,
  profileSlugFromPageId,
  isAppPageId,
  isDiscoverPageId,
  isNonLibraryPageId,
  makeWorkspace,
  moveTab,
  setTabPinned,
  insertTabAfter,
  nextActiveAfterClosing,
  newWorkspaceId,
  normalizeTabOrder,
  ensureUniqueTabIds,
  pushClosedTabs,
} from './services/workspaceTabs';
import { WorkspaceTabMenu, type TabMenuEntry, type TabMenuHeader } from './components/WorkspaceTabMenu';
import { ActiveFilterStrip, TrackListViewMenu } from './components/TrackListViewMenu';
import {
  EMPTY_TRACK_FILTERS,
  activeFilterCount,
  collectFacets,
  fitColumns,
  flexColumnWidths,
  titleMetaParts,
  trackPassesFilters,
  type ColumnFit,
  type TrackFilters,
} from './services/trackListLayout';

const COLUMNS: ColumnDef[] = [
  { key: 'track_no', label: '#', isMono: true },
  { key: 'title', label: 'Title' },
  { key: 'rating', label: 'Rating', isOptional: true },
  { key: 'artist', label: 'Artist' },
  { key: 'album', label: 'Album' },
  { key: 'year', label: 'Year' },
  { key: 'format', label: 'Format' },
  { key: 'cat', label: 'Catalog no.', isMono: true },
  { key: 'bc', label: 'Barcode', isMono: true, isOptional: true },
  { key: 'mbid', label: 'MBID', isMono: true },
  { key: 'isrc', label: 'ISRC', isMono: true },
  { key: 'len', label: 'Length' },
  { key: 'bpm', label: 'BPM', isOptional: true },
  { key: 'key', label: 'Key', isOptional: true },
];

const DEFAULT_VISIBILITY: Record<ColumnKey, boolean> = {
  track_no: true,
  title: true,
  rating: true,
  notes: true,
  artist: true,
  album: true,
  year: true,
  format: true,
  cat: true,
  mbid: true,
  isrc: true,
  len: true,
  bc: false,
  bpm: false,
  key: false,
};

/** A window that should own the keyboard: page modals, dialogs, the account window. */
const MODAL_WINDOW_SELECTOR = '.dlg.on, .page-modal, .app-dialog, .media-cluster-modal';
function isModalWindowOpen(): boolean {
  return typeof document !== 'undefined' && document.querySelector(MODAL_WINDOW_SELECTOR) !== null;
}

function isDescendant(tree: LibraryNode[], parentId: string, candidateChildId: string): boolean {
  const parentNode = findNodeById(tree, parentId);
  if (!parentNode) return false;
  const check = (node: LibraryNode): boolean => {
    if (node.id === candidateChildId) return true;
    for (const c of node.children || []) {
      if (check(c)) return true;
    }
    return false;
  };
  return (parentNode.children || []).some(check);
}

function flattenVisibleTree(nodes: LibraryNode[], openMap: Record<string, boolean>): LibraryNode[] {
  const result: LibraryNode[] = [];
  for (const n of nodes) {
    result.push(n);
    if (openMap[n.id] && n.children && n.children.length > 0) {
      result.push(...flattenVisibleTree(n.children, openMap));
    }
  }
  return result;
}

export type { Workspace } from './services/workspaceTabs';

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width?: number;
  height?: number;
}

interface NavMenuSavedState {
  isOpen: boolean;
  isPinned: boolean;
  position: { x: number; y: number } | null;
  width: number;
  /** Height the user dragged the window to; null follows the content. */
  height: number | null;
  dockSide?: 'floating' | 'left' | 'right';
}

/** Pages that open with the artwork hero header (the workspace bar docks at its foot). */
const hasHeroBanner = (node: LibraryNode) =>
  node.type === 'Album' || node.type === 'Artist' || node.type === 'Playlist' || node.type === 'Folder' || node.type === 'Profile';

const getInitialNavMenuState = (): NavMenuSavedState => {
  try {
    const saved = localStorage.getItem('fmsort_nav_menu_state');
    const savedDock = localStorage.getItem('fmsort_lib_dock_side');
    const dockSide: 'floating' | 'left' | 'right' =
      savedDock === 'left' || savedDock === 'right' || savedDock === 'floating'
        ? savedDock
        : 'floating';

    const savedDockedWidth = localStorage.getItem('fmsort_docked_sidebar_width');
    const parsedDockedW = savedDockedWidth ? parseInt(savedDockedWidth, 10) : NaN;
    const isDocked = dockSide === 'left' || dockSide === 'right';

    if (saved) {
      const parsed = JSON.parse(saved);
      const effectiveDockSide: 'floating' | 'left' | 'right' =
        parsed.dockSide === 'left' || parsed.dockSide === 'right' || parsed.dockSide === 'floating'
          ? parsed.dockSide
          : dockSide;

      let width = 340;
      if ((effectiveDockSide === 'left' || effectiveDockSide === 'right') && !isNaN(parsedDockedW) && parsedDockedW >= 200 && parsedDockedW <= 900) {
        width = parsedDockedW;
      } else if (typeof parsed.width === 'number' && parsed.width >= 200 && parsed.width <= 900) {
        width = parsed.width;
      }

      return {
        isOpen: parsed.isOpen !== undefined ? Boolean(parsed.isOpen) : (effectiveDockSide === 'left' || effectiveDockSide === 'right'),
        isPinned: Boolean(parsed.isPinned),
        position:
          parsed.position &&
          typeof parsed.position.x === 'number' &&
          !isNaN(parsed.position.x) &&
          typeof parsed.position.y === 'number' &&
          !isNaN(parsed.position.y)
            ? { x: parsed.position.x, y: parsed.position.y }
            : null,
        width,
        height: typeof parsed.userHeight === 'number' && parsed.userHeight >= MIN_LIBRARY_HEIGHT ? parsed.userHeight : null,
        dockSide: effectiveDockSide,
      };
    } else if (isDocked) {
      const width = !isNaN(parsedDockedW) && parsedDockedW >= 200 && parsedDockedW <= 900 ? parsedDockedW : 340;
      return {
        isOpen: true,
        isPinned: false,
        position: null,
        width,
        height: null,
        dockSide,
      };
    }
  } catch {}
  return {
    isOpen: false,
    isPinned: false,
    position: null,
    width: 340,
    height: null,
    dockSide: 'floating',
  };
};

// Live loads when it is first opened, so it adds nothing to starting the app
const LivePage = lazy(() => import('./components/live/LivePage').then(m => ({ default: m.LivePage })));
const LiveEventPage = lazy(() => import('./components/live/LiveEventPage').then(m => ({ default: m.LiveEventPage })));

/** The signed-in account's username: their own profile lives at /<username> as well as /profile. */
let ownProfileSlug = '';

const isProfilePathname = (pathname: string): boolean => {
  const clean = (pathname || '/').replace(/\/+$/, '') || '/';
  if (ownProfileSlug && usernameFromPath(clean) === ownProfileSlug) return true;
  return clean === '/profile' || clean.endsWith('/profile');
};

/** The username in a /<username> address when it is someone else's profile, else ''. */
const publicSlugFromPath = (pathname: string): string => {
  const name = usernameFromPath(pathname);
  return name && name !== ownProfileSlug ? name : '';
};

/** Live in an address: 'home' for /live, an event id for /live/<id>, else ''. */
const liveTargetFromPath = (pathname: string): string => (isLivePath(pathname) ? eventFromPath(pathname) || 'home' : '');

const isMediaPathname = (pathname: string): boolean => {
  const clean = (pathname || '/').replace(/\/+$/, '') || '/';
  return clean === '/media' || clean.endsWith('/media');
};

/** The workspace tab shortcuts: ⌘/Ctrl + T, ⇧T, W, Tab, PageUp/Down, 1–9, and the same with Alt (⌥) instead. */
const isTabShortcut = (e: KeyboardEvent): boolean => {
  const code = e.code;
  const cmd = (e.metaKey || e.ctrlKey) && !e.altKey;
  const alt = e.altKey && !e.metaKey && !e.ctrlKey;
  if (code === 'Tab') return e.ctrlKey && !e.metaKey && !e.altKey;
  if (!cmd && !alt) return false;
  if (code === 'KeyT' || code === 'KeyW' || /^Digit[1-9]$/.test(code)) return true;
  if (cmd && (code === 'PageDown' || code === 'PageUp')) return true;
  return alt && e.shiftKey && (code === 'BracketRight' || code === 'BracketLeft' || code === 'ArrowRight' || code === 'ArrowLeft');
};

const getAppRootPathname = (pathname?: string): string => {
  const raw = pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
  // Profile addresses (/<username>) sit on the root
  if (usernameFromPath(raw) || isLivePath(raw)) return '/';
  if (isProfilePathname(raw)) {
    const stripped = raw.replace(/\/profile\/?$/, '');
    return stripped ? `${stripped}/` : '/';
  }
  if (isMediaPathname(raw)) {
    const stripped = raw.replace(/\/media\/?$/, '');
    return stripped ? `${stripped}/` : '/';
  }
  return raw || '/';
};

const getProfilePathname = (pathname?: string): string => {
  if (ownProfileSlug) return `/${ownProfileSlug}`;
  const root = getAppRootPathname(pathname);
  const cleanRoot = root.replace(/\/+$/, '');
  return `${cleanRoot}/profile`;
};

const getDefaultLocalProfile = (deezerSession: DeezerSession | null): LocalProfileData => {
  const dzName = deezerSession?.user?.name?.trim() || '';
  const sanitizedHandle = dzName
    ? dzName.toLowerCase().replace(/[^a-z0-9_]+/g, '') || 'selector'
    : 'selector';
  return {
    displayName: dzName || 'My Library',
    handle: sanitizedHandle,
    bio: '',
    location: '',
    avatarUrl: deezerSession?.user?.picture || '',
    website: '',
  };
};

/** Track table columns: these keep their width, the flexible ones share what is left. */
const FIXED_COLUMN_WIDTHS: Record<string, number> = {
  track_no: 38,
  rating: 106,
  notes: 150,
  year: 52,
  format: 70,
  cat: 96,
  bc: 86,
  mbid: 76,
  isrc: 92,
  len: 76,
  bpm: 48,
  key: 46,
};
/** [normal, with the Rate Mode columns] */
const FLEXIBLE_COLUMN_SHARES: Record<string, [string, string]> = {
  title: ['32%', '26%'],
  artist: ['22%', '17%'],
  album: ['22%', '17%'],
};
/** On narrow pages the table scrolls sideways instead of squeezing Title, Artist and Album away. */
const FLEXIBLE_COLUMN_MIN = 130;

/** Above the library drawer (1100), below its popups (1200+) and every modal. */
const SELECTION_ACTIONS_Z = 1150;

/** Renders into `target` when there is one, in place otherwise. */
const portalWhen = (target: HTMLElement | null, children: React.ReactElement): React.ReactNode =>
  target ? createPortal(children, target) : children;

// An account's profile is only cached; the signed-out one is kept apart so neither overwrites the other
const ACCOUNT_PROFILE_KEY = 'fmsort_account_profile';
const LOCAL_PROFILE_KEY = 'fmsort_local_profile';

function readStoredProfile(key: string): LocalProfileData | null {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}

function writeStoredProfile(key: string, profile: LocalProfileData | null): void {
  try {
    if (profile) localStorage.setItem(key, JSON.stringify(profile));
    else localStorage.removeItem(key);
  } catch {}
}

export const App: React.FC = () => {
  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => {
    try {
      const saved = localStorage.getItem('fmsort_workspaces');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return ensureUniqueTabIds(normalizeTabOrder(parsed));
        }
      }
    } catch {}
    return [{ id: 'ws-1', nodeId: '', history: [], historyIndex: 0 }];
  });
  // Recently closed tabs, newest first (Reopen closed tab, the new-tab picker)
  const [closedTabs, setClosedTabs] = useState<Workspace[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('fmsort_closed_workspaces') || '[]');
      return Array.isArray(saved) ? saved.slice(0, 12) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('fmsort_closed_workspaces', JSON.stringify(closedTabs));
    } catch {}
  }, [closedTabs]);
  // Names and avatars of profiles seen this session, for tabs opened before or after the page loaded
  const [profileTabMeta, setProfileTabMeta] = useState<Record<string, { label: string; cover: string | null }>>({});
  // Right-click menu on a tab (wsId) or on the empty tab strip (wsId null)
  const [tabMenu, setTabMenu] = useState<{ x: number; y: number; wsId: string | null } | null>(null);
  // Tab being dragged to reorder, and where it would land
  const draggingTabIdRef = useRef<string | null>(null);
  const [tabDropMark, setTabDropMark] = useState<{ wsId: string; side: 'before' | 'after' } | null>(null);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('fmsort_active_workspace_id');
      if (saved) return saved;
    } catch {}
    return 'ws-1';
  });

  const [workspacePickerOpen, setWorkspacePickerOpen] = useState(false);
  const [workspacePickerSearch, setWorkspacePickerSearch] = useState('');
  const workspacePickerRef = useRef<HTMLDivElement>(null);
  const workspaceAddContainerRef = useRef<HTMLDivElement>(null);
  const workspacesDockRef = useRef<HTMLDivElement>(null);
  const [pickerPosition, setPickerPosition] = useState({
    openBelow: false,
    width: 340,
    maxHeight: 440,
    offsetX: 0,
  });

  // Detached-but-connected Library Window & Workspace Drawer (Independently Movable & Resizable)
  const initialNavMenuStateRef = useRef<NavMenuSavedState>(getInitialNavMenuState());
  const [treeDropdownOpen, setTreeDropdownOpen] = useState<boolean>(initialNavMenuStateRef.current.isOpen);
  const [isMenuPinned, setIsMenuPinned] = useState<boolean>(initialNavMenuStateRef.current.isPinned);
  const isMenuPinnedRef = useRef(isMenuPinned);
  isMenuPinnedRef.current = isMenuPinned;
  const isDraggingMenuRef = useRef(false);
  const isResizingDrawerRef = useRef(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(initialNavMenuStateRef.current.position);
  const [menuWidth, setMenuWidth] = useState<number>(initialNavMenuStateRef.current.width);
  const [userLibHeight, setUserLibHeight] = useState<number | null>(initialNavMenuStateRef.current.height);
  const [contentLibHeight, setContentLibHeight] = useState<number>(480);
  const dropdownContainerRef = useRef<HTMLDivElement>(null);

  // Real Sidebar Docking Mode ('floating' | 'left' | 'right')
  const [savedLibDockSide, setLibDockSide] = useState<'floating' | 'left' | 'right'>(() => {
    try {
      const saved = localStorage.getItem('fmsort_lib_dock_side');
      if (saved === 'left' || saved === 'right' || saved === 'floating') return saved;
      if (initialNavMenuStateRef.current.dockSide) return initialNavMenuStateRef.current.dockSide;
    } catch {}
    return 'floating';
  });

  useEffect(() => {
    try {
      localStorage.setItem('fmsort_lib_dock_side', savedLibDockSide);
    } catch {}
  }, [savedLibDockSide]);

  // Persist docked sidebar width separately for immediate restoration
  useEffect(() => {
    if (savedLibDockSide !== 'floating') {
      try {
        localStorage.setItem('fmsort_docked_sidebar_width', String(menuWidth));
      } catch {}
    }
  }, [menuWidth, savedLibDockSide]);

  /** The Index drawer: open, or folded into its dock button (see openIndex). */
  const [indexMode, setIndexMode] = useState<'collapsed' | 'open'>('collapsed');
  const indexModeRef = useRef(indexMode);
  indexModeRef.current = indexMode;
  // Settings › Interface › Sidebar drawers: the Index (and a detached library) docked full height on one side
  const [drawerSidebar, setDrawerSidebarState] = useState<DrawerSidebarSide>(readDrawerSidebar);
  const setDrawerSidebar = (side: DrawerSidebarSide) => {
    setDrawerSidebarState(side);
    try {
      localStorage.setItem(DRAWER_SIDEBAR_KEY, side);
    } catch {}
  };
  const [indexSidebarWidth, setIndexSidebarWidth] = useState<number>(() => {
    try {
      const w = parseInt(localStorage.getItem(INDEX_SIDEBAR_WIDTH_KEY) ?? '', 10);
      return Number.isFinite(w) && w >= 220 ? w : LIBRARY_WIDTH;
    } catch {
      return LIBRARY_WIDTH;
    }
  });
  const isResizingIndexRef = useRef(false);

  // Visual edge snap indicator when dragging library drawer
  const [snapGhostSide, setSnapGhostSide] = useState<'left' | 'right' | null>(null);

  // Independent Workspace Drawer Position
  const [wsDrawerPosition, setWsDrawerPosition] = useState<{ x: number; y: number } | null>(() => {
    try {
      const saved = localStorage.getItem('fmsort_ws_drawer_position');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          parsed &&
          typeof parsed.x === 'number' &&
          !isNaN(parsed.x) &&
          typeof parsed.y === 'number' &&
          !isNaN(parsed.y)
        ) {
          return { x: parsed.x, y: parsed.y };
        }
      }
    } catch {}
    return null;
  });
  const [isInteractingWs, setIsInteractingWs] = useState(false);

  // The dock has two shapes: the bar above the list (the default home, always above the Rate Mode
  // bar) or the floating tab. The bar lives in a slot on the crate page; pages without one show the
  // floating dock. The `_v2` key makes the bar the default for everyone: the old key was always
  // written, so it can't tell a chosen 'floating' from the old default.
  const [wsDockMode, setWsDockMode] = useState<'floating' | 'bar'>(() => {
    try {
      return localStorage.getItem('fmsort_ws_dock_mode_v2') === 'floating' ? 'floating' : 'bar';
    } catch {
      return 'bar';
    }
  });
  const [wsBarSlot, setWsBarSlot] = useState<HTMLDivElement | null>(null);
  const [wsDragPhase, setWsDragPhase] = useState<'idle' | 'dragging' | 'over-bar'>('idle');
  const isWsBar = wsDockMode === 'bar' && wsBarSlot !== null;
  // Your profile's tabs spring to the left when the workspace tabs float, and back when they dock
  // (while the dock is being dragged the bar slot opens as a drop zone, so the tabs make room for it too)
  const wsSlotOpen = wsDockMode === 'bar' || wsDragPhase !== 'idle';
  const ownProfileTabsRef = useSpringSlide<HTMLDivElement>(wsSlotOpen);
  // The tab strip is rendered once, into this host, and the host is moved between pages' bar slots
  // (or back to the app root when floating). Portalling straight into each page's slot remounted the
  // strip on every tab switch, so it faded back in and lost its scroll and focus.
  const [wsBarHost] = useState<HTMLDivElement>(() => {
    const host = document.createElement('div');
    host.className = 'workspace-bar-host';
    host.style.display = 'contents';
    return host;
  });
  const [wsFloatAnchor, setWsFloatAnchor] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const parent = isWsBar ? wsBarSlot : wsFloatAnchor;
    if (parent && wsBarHost.parentNode !== parent) parent.appendChild(wsBarHost);
  }, [isWsBar, wsBarSlot, wsFloatAnchor, wsBarHost]);

  useEffect(() => {
    try {
      localStorage.setItem('fmsort_ws_dock_mode_v2', wsDockMode);
      localStorage.removeItem('fmsort_ws_dock_mode');
    } catch {}
  }, [wsDockMode]);
  const isDraggingWsRef = useRef(false);

  // Persist Workspace Drawer Position
  useEffect(() => {
    try {
      if (wsDrawerPosition) {
        localStorage.setItem('fmsort_ws_drawer_position', JSON.stringify(wsDrawerPosition));
      } else {
        localStorage.removeItem('fmsort_ws_drawer_position');
      }
    } catch {}
  }, [wsDrawerPosition]);

  // Save library window & docked sidebar state across page closes and reloads
  useEffect(() => {
    try {
      localStorage.setItem(
        'fmsort_nav_menu_state',
        JSON.stringify({
          isOpen: treeDropdownOpen,
          isPinned: isMenuPinned,
          position: menuPosition,
          width: menuWidth,
          userHeight: userLibHeight,
          dockSide: savedLibDockSide,
        })
      );
    } catch (e) {
      console.warn('Could not save nav menu state to localStorage', e);
    }
  }, [treeDropdownOpen, isMenuPinned, menuPosition, menuWidth, userLibHeight, savedLibDockSide]);

  // --- Drawer layout: the space sidebars leave, then every floating drawer placed inside it ---
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [searchSidebarWidth, setSearchSidebarWidth] = useState(440);
  const windowSize = useWindowSize();
  const [dockSizeRef, dockSize] = useElementSize({ w: 280, h: 38 });
  const [actionsSizeRef, actionsSize] = useElementSize({ w: 240, h: 34 });

  // Phones have no room for a sidebar. The search sidebar owns the right edge while it is open.
  // With Sidebar drawers on, the setting's side wins over where the library was last dragged.
  const sidebarSetting: DrawerSidebarSide = windowSize.w < NARROW_WIDTH ? 'off' : drawerSidebar;
  const wantedLibDockSide = sidebarSetting !== 'off' ? sidebarSetting : savedLibDockSide;
  const libDockSide =
    windowSize.w < NARROW_WIDTH
      ? 'floating'
      : wantedLibDockSide === 'right' && importModalOpen
        ? 'left'
        : wantedLibDockSide;
  const libWidth =
    libDockSide === 'floating'
      ? Math.min(LIBRARY_WIDTH, windowSize.w - 20)
      : Math.min(menuWidth, maxDockedLibraryWidth(windowSize.w));
  // The Index as a sidebar: on the setting's side (the left while Add Music owns the right). When it and
  // Add Music don't both fit next to the page, it floats again while searching.
  const indexSideWidth = Math.min(indexSidebarWidth, maxDockedLibraryWidth(windowSize.w));
  const isIndexSidebar =
    sidebarSetting !== 'off' && !(importModalOpen && !fitsBothSidebars(windowSize.w, indexSideWidth));
  const indexSide: 'left' | 'right' = sidebarSetting === 'right' && !importModalOpen ? 'right' : 'left';
  const isIndexSidebarOpen = isIndexSidebar && indexMode === 'open';
  const indexInset = isIndexSidebarOpen ? indexSideWidth : 0;
  // A docked library steps aside while searching if both sidebars would squeeze the page away
  const isLibSidebarOpen =
    treeDropdownOpen &&
    libDockSide !== 'floating' &&
    !(importModalOpen && !fitsBothSidebars(windowSize.w, libWidth + indexInset));
  const sidebarInsets = {
    left: (isLibSidebarOpen && libDockSide === 'left' ? libWidth : 0) + (indexSide === 'left' ? indexInset : 0),
    right:
      (isLibSidebarOpen && libDockSide === 'right' ? libWidth : 0) +
      (indexSide === 'right' ? indexInset : 0) +
      (importModalOpen && windowSize.w >= NARROW_WIDTH ? searchSidebarWidth : 0),
  };
  const drawerArea: Area = {
    left: sidebarInsets.left,
    top: 0,
    right: windowSize.w - sidebarInsets.right,
    bottom: windowSize.h,
  };
  const searchMaxWidth = fitSearchWidth(800, windowSize.w, (isLibSidebarOpen ? libWidth : 0) + indexInset);

  const setWorkspacesDock = useCallback(
    (el: HTMLDivElement | null) => {
      workspacesDockRef.current = el;
      dockSizeRef(el);
    },
    [dockSizeRef]
  );

  // "Select Multiple" Mode state
  const [selectMultipleMode, setSelectMultipleMode] = useState(false);
  // Attached Control Drawer (Selection Actions) placement relative to Workspace Dock

  const dragHoverTimeoutRef = useRef<any>(null);
  const draggedTracksRef = useRef<number[]>([]);
  const draggedNodesRef = useRef<string[]>([]);
  const isSwitchingWorkspaceDragRef = useRef<boolean>(false);
  const activeWorkspaceIdRef = useRef<string>(activeWorkspaceId);
  const activeNodeIdRef = useRef<string>('');

  // Persist workspaces across page reloads. Each account (and the signed-out browser library) has its own
  // set of tabs, so tabs from one library never show up in another.
  const tabsOwnerRef = useRef<string | null>((() => {
    try {
      return localStorage.getItem('fmsort_workspaces_owner');
    } catch {
      return null;
    }
  })());
  useEffect(() => {
    // Two tabs must never share an id, whatever made them: fix it before anything acts on it
    const unique = ensureUniqueTabIds(workspaces);
    if (unique !== workspaces) {
      setWorkspaces(unique);
      return;
    }
    try {
      if (workspaces.length > 0) {
        localStorage.setItem('fmsort_workspaces', JSON.stringify(workspaces));
        if (tabsOwnerRef.current) localStorage.setItem(`fmsort_workspaces::${tabsOwnerRef.current}`, JSON.stringify(workspaces));
      }
    } catch {}
  }, [workspaces]);

  useEffect(() => {
    try {
      if (activeWorkspaceId) {
        localStorage.setItem('fmsort_active_workspace_id', activeWorkspaceId);
        if (tabsOwnerRef.current) localStorage.setItem(`fmsort_active_workspace_id::${tabsOwnerRef.current}`, activeWorkspaceId);
      }
    } catch {}
  }, [activeWorkspaceId]);
  const [isWorkspaceDropTarget, setIsWorkspaceDropTarget] = useState<string | null>(null);
  const [savedPinIds, setSavedPinIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('fmsort_pinned_crates');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Category System State (Sections folders across library drawer & selectors)
  const [customCategories, setCustomCategories] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('fmsort_custom_categories');
      let list: string[] = saved ? JSON.parse(saved) : [];
      // One-time cleanup: older builds persisted 4 built-in default categories.
      // Categories are now user-created only, so strip those legacy defaults once.
      if (!localStorage.getItem('fmsort_categories_v2')) {
        const legacyDefaults = ['Playlists', 'Genres', 'Collections', 'Archive'];
        list = list.filter(c => !legacyDefaults.includes(c));
        localStorage.setItem('fmsort_custom_categories', JSON.stringify(list));
        localStorage.setItem('fmsort_categories_v2', '1');
      }
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  });

  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('fmsort_collapsed_categories');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  // Library drawer details popup: which item, and the button it hangs off
  const [crateInfo, setCrateInfo] = useState<{ nodeId: string; anchor: HTMLElement } | null>(null);
  const closeCrateInfo = useCallback(() => setCrateInfo(null), []);

  const [dragOverCategory, setDragOverCategory] = useState<string | null>(null);
  const [isDragOverUncategorized, setIsDragOverUncategorized] = useState(false);
  const [renamingCategory, setRenamingCategory] = useState<string | null>(null);
  const [categoryRenameDraft, setCategoryRenameDraft] = useState('');
  const [newContainerInitialCategory, setNewContainerInitialCategory] = useState<string | undefined>(undefined);
  const [clipboard, setClipboard] = useState<ClipboardState | null>(() => {
    try {
      const saved = sessionStorage.getItem('fmsort_clipboard');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (clipboard) {
        sessionStorage.setItem('fmsort_clipboard', JSON.stringify(clipboard));
      } else {
        sessionStorage.removeItem('fmsort_clipboard');
      }
    } catch {}
  }, [clipboard]);
  const [tree, setTree] = useState<LibraryNode[]>([]);
  const [loading, setLoading] = useState(true);
  const [profileTab, setProfileTab] = useState<ProfileTab>('overview');
  /** Artist, album and crate pages: Tracks first on every visit (nothing remembered). */
  const [pageTab, setPageTab] = useState<PageTab>('tracks');
  const [isProfileMode, setIsProfileMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return isProfilePathname(window.location.pathname);
    }
    return false;
  });
  const isProfileModeRef = useRef(isProfileMode);
  isProfileModeRef.current = isProfileMode;
  const [isMediaMode, setIsMediaMode] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return isMediaPathname(window.location.pathname);
    }
    return false;
  });
  const isMediaModeRef = useRef(isMediaMode);
  isMediaModeRef.current = isMediaMode;
  // Someone else's profile (ymfm.pw/<username>), shown in place of the crate page
  const [publicProfileSlug, setPublicProfileSlugState] = useState<string>(() =>
    typeof window !== 'undefined' ? publicSlugFromPath(window.location.pathname) : ''
  );
  // Live (/live) or one show (/live/<id>), shown in place of the crate page: '', 'home' or an event id
  const [livePage, setLivePage] = useState<string>(() => (typeof window !== 'undefined' ? liveTargetFromPath(window.location.pathname) : ''));
  const livePageRef = useRef(livePage);
  /** Names and pictures for the tabs of shows opened, kept so a reload names them at once. */
  const [liveTabMeta, setLiveTabMeta] = useState<Record<string, { label: string; cover: string | null }>>(() => {
    try {
      return JSON.parse(localStorage.getItem('yama:live-tabs') || '{}') || {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('yama:live-tabs', JSON.stringify(Object.fromEntries(Object.entries(liveTabMeta).slice(-30))));
    } catch {}
  }, [liveTabMeta]);
  livePageRef.current = livePage;
  /** Every move to another page goes through here, so it also leaves Live. */
  const setPublicProfileSlug = (slug: string) => {
    livePageRef.current = '';
    setLivePage('');
    setPublicProfileSlugState(slug);
  };
  const [selectedMediaArchiveDate, setSelectedMediaArchiveDate] = useState<string | null>(null);
  const [mediaArchives, setMediaArchives] = useState<MediaArchiveSummary[]>(
    () => getCachedMediaNews(null)?.availableArchives || []
  );
  const [activeNodeId, setActiveNodeId] = useState<string>(() => {
    if (typeof window !== 'undefined' && isProfilePathname(window.location.pathname)) {
      return LOCAL_PROFILE_NODE_ID;
    }
    return '';
  });
  activeWorkspaceIdRef.current = activeWorkspaceId;
  activeNodeIdRef.current = activeNodeId;
  const [openNodes, setOpenNodes] = useState<Record<string, boolean>>({
    f1: true,
    brain: true,
    neu: true,
    p1: true,
    g1: true,
    p2: true,
  });
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>(() => {
    try {
      const saved = localStorage.getItem('fmsort_collapsed_sections');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  // Persist container collapse/expand choices across page reloads
  useEffect(() => {
    try {
      localStorage.setItem('fmsort_collapsed_sections', JSON.stringify(collapsedSections));
    } catch {}
  }, [collapsedSections]);
  const [loadingAlbumIds, setLoadingAlbumIds] = useState<Set<string>>(new Set());
  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<number>>(new Set());
  const [visibleColumns, setVisibleColumns] = useState<Record<ColumnKey, boolean>>(() => {
    try {
      const saved = localStorage.getItem('fmsort_cols');
      return saved ? { ...DEFAULT_VISIBILITY, ...JSON.parse(saved) } : DEFAULT_VISIBILITY;
    } catch {
      return DEFAULT_VISIBILITY;
    }
  });
  const [sortConfig, setSortConfig] = useState<{ key: ColumnKey; direction: 'asc' | 'desc' } | null>(null);
  const [filterText, setFilterText] = useState('');
  const [isScrolled, setIsScrolled] = useState(false);

  // Media and library share one scroller: remember where each was, so switching back and forth
  // lands where you left instead of inheriting the other page's position.
  const mainScrollRef = useRef<HTMLElement>(null);
  const pageScrollRef = useRef({ media: 0, library: 0, libraryNodeId: '', live: {} as Record<string, number> });
  useLayoutEffect(() => {
    const el = mainScrollRef.current;
    if (!el) return;
    const saved = pageScrollRef.current;
    el.scrollTop = livePage
      ? saved.live[livePage] || 0
      : isMediaMode
      ? saved.media
      : saved.libraryNodeId === activeNodeIdRef.current
        ? saved.library
        : 0;
    setIsScrolled(el.scrollTop > 15);
  }, [isMediaMode, livePage]);
  const [activeTrack, setActiveTrack] = useState<Track | null>(null);

  // Modals state
  const [searchInitialQuery, setSearchInitialQuery] = useState<string>('');
  const [searchInitialTargetNodeId, setSearchInitialTargetNodeId] = useState<string>('');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteInitialMode, setCommandPaletteInitialMode] = useState<PaletteMode>('library');
  const [newContainerOpen, setNewContainerOpen] = useState(false);
  const [newTrackOpen, setNewTrackOpen] = useState(false);
  const [newTrackTargetNode, setNewTrackTargetNode] = useState<LibraryNode | null>(null);
  const [moveTracksOpen, setMoveTracksOpen] = useState(false);
  const [nodeEditOpen, setNodeEditOpen] = useState(false);
  const [nodeToEdit, setNodeToEdit] = useState<LibraryNode | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  /** Settings live in the Index drawer (Index › Settings); this is the section it shows. */
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('accounts');
  /** What the Index window shows: its own pages, or the library tree (while the library is attached). */
  const [libPanelView, setLibPanelView] = useState<'library' | 'index'>('index');
  /**
   * The library normally lives inside the Index (its first row opens it as an Index tab). Detached,
   * it gets its own header button again and opens as its own drawer.
   */
  const [libraryDetached, setLibraryDetachedState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('fmsort_lib_detached') === '1';
    } catch {
      return false;
    }
  });
  const libraryDetachedRef = useRef(libraryDetached);
  libraryDetachedRef.current = libraryDetached;
  const setLibraryDetached = (detached: boolean) => {
    setLibraryDetachedState(detached);
    try {
      localStorage.setItem('fmsort_lib_detached', detached ? '1' : '0');
    } catch {}
  };
  /**
   * The Index is a free-floating, always-pinned drawer: its dock button, Escape or its close button
   * open and close it. Navigating and clicking elsewhere leave it open.
   */
  // (indexMode itself is declared with the drawer layout, which needs it)
  const indexWindowRef = useRef<HTMLDivElement>(null);
  const collapseIndex = () => setIndexMode('collapsed');
  const openIndex = () => {
    // First open: fix it where it starts, so it never follows the dock. Below a workspace bar, measure the
    // bar now: the last layout pass can predate the page settling (8px low on a fresh load).
    const barRect = isWsBar && wsBarSlot ? wsBarSlot.getBoundingClientRect() : null;
    const startAt = barRect
      ? { x: barRect.left + GAP, y: Math.max(0, Math.min(barRect.bottom, window.innerHeight / 2)) + GAP }
      : indexDefaultPosRef.current;
    setIndexPos(prev => prev ?? startAt);
    setIndexMode('open');
    setIndexShaded(false);
  };
  /**
   * Where the Index window sits: a free-floating drawer, not attached to its dock button. The first
   * time it opens it starts next to the dock, then stays wherever it is dragged (kept per browser).
   */
  const [indexPos, setIndexPos] = useState<{ x: number; y: number } | null>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('fmsort_index_pos') || 'null');
      if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') return { x: saved.x, y: saved.y };
    } catch {}
    return null;
  });
  const indexDefaultPosRef = useRef<{ x: number; y: number }>({ x: 16, y: 120 });
  useEffect(() => {
    try {
      if (indexPos) localStorage.setItem('fmsort_index_pos', JSON.stringify(indexPos));
      else localStorage.removeItem('fmsort_index_pos');
    } catch {}
  }, [indexPos]);
  /** A floating drawer rolled up into its header (double-click the header to toggle). */
  const [libShaded, setLibShaded] = useState(false);
  // The Index window rolls up to its header too (double-click its header); opening it on a page unrolls it
  const [indexShaded, setIndexShaded] = useState(false);
  const [indexShadeHeight, setIndexShadeHeight] = useState(36);
  const [libShadeHeight, setLibShadeHeight] = useState(46);
  /** The page the Index drawer shows, and which way it last moved (for the slide). */
  const [indexPage, setIndexPage] = useState<IndexPageId>('home');
  const [indexDirection, setIndexDirection] = useState<'forward' | 'back'>('forward');
  const goIndexPage = (page: IndexPageId, direction?: 'forward' | 'back') => {
    // Leaving a former modal's subpage closes that window
    if (page !== 'tool') leaveIndexSubpage();
    setIndexDirection(direction ?? (page === 'home' ? 'back' : 'forward'));
    setIndexPage(page);
  };
  /** Back from an Index page: a subpage returns to its parent (Report → Settings › Privacy), the rest to the hub. */
  const goIndexBack = () => {
    const parent = indexPageParent(indexPage);
    // A subpage over another (a confirm from Edit folder): Back answers it and shows the one under it
    if (indexPage === 'tool' && closeTopIndexSubpage()) {
      openIndex();
      return;
    }
    if (parent === 'settings' && indexPage === 'report') setSettingsSection('privacy');
    goIndexPage(parent ?? 'home', 'back');
    openIndex();
  };
  /** Open the Index on one of its pages. */
  const openIndexPage = (page: IndexPageId) => {
    goIndexPage(page);
    // Known at once, so a window closing in the same moment doesn't send the Index back over this page
    indexPageRef.current = page;
    setLibPanelView('index');
    openIndex();
  };
  /** Open the Index on Settings (optionally a section). `toggle` collapses it if Settings is already showing. */
  const openSettings = (section?: SettingsSection, toggle = false) => {
    if (toggle && indexMode === 'open' && libPanelView === 'index' && indexPage === 'settings') {
      collapseIndex();
      return;
    }
    if (section) setSettingsSection(section);
    openIndexPage('settings');
  };
  /**
   * Show the library: its own window once detached, otherwise the Index opened on the library.
   * 'toggle' hides it again if it is already showing.
   */
  const showLibrary = (mode: 'open' | 'toggle') => {
    if (libraryDetached) {
      setLibShaded(false);
      setTreeDropdownOpen(prev => (mode === 'toggle' ? !prev : true));
      return;
    }
    if (mode === 'toggle' && indexMode === 'open' && libPanelView === 'library') {
      collapseIndex();
      return;
    }
    setLibPanelView('library');
    openIndex();
  };
  const showLibraryRef = useRef(showLibrary);
  showLibraryRef.current = showLibrary;
  const openIndexPageRef = useRef(openIndexPage);
  openIndexPageRef.current = openIndexPage;
  const goIndexPageRef = useRef(goIndexPage);
  goIndexPageRef.current = goIndexPage;
  const indexPageRef = useRef(indexPage);
  indexPageRef.current = indexPage;
  // Dialogs opened from an Index page go back to it
  setIndexContext(indexPage, indexMode === 'open' && libPanelView === 'index');
  /** This browser's own Deezer link, used while signed out. Accounts keep theirs on the server. */
  const readBrowserDeezerSession = (): DeezerSession | null => {
    try {
      const s = localStorage.getItem('fmsort_deezer_session');
      if (s) return JSON.parse(s);
      const a = localStorage.getItem('fmsort_deezer_arl');
      if (a) return { isLinked: true, arl: a };
      return null;
    } catch {
      return null;
    }
  };
  const writeBrowserDeezerSession = (session: DeezerSession | null) => {
    try {
      if (session?.arl) {
        localStorage.setItem('fmsort_deezer_session', JSON.stringify({ ...session, expired: undefined }));
        localStorage.setItem('fmsort_deezer_arl', session.arl);
      } else {
        localStorage.removeItem('fmsort_deezer_session');
        localStorage.removeItem('fmsort_deezer_arl');
      }
    } catch {}
  };
  const [deezerSession, setDeezerSession] = useState<DeezerSession | null>(readBrowserDeezerSession);
  /** ARL whose "expired" notice was dismissed, so it isn't shown again for the same code. */
  const [arlExpiryDismissed, setArlExpiryDismissed] = useState<string | null>(null);

  /**
   * Loads the Deezer link for whoever is using the app: the account's saved ARL when signed in,
   * this browser's otherwise. `adoptBrowserArl` carries over an ARL this browser linked before
   * accounts saved them (only on page load, never on a fresh sign-in on a shared browser).
   */
  const loadDeezerSession = async (authenticated: boolean, adoptBrowserArl = false) => {
    if (!authenticated) {
      const browser = readBrowserDeezerSession();
      setDeezerSession(browser);
      if (browser?.arl && (await isBrowserDeezerArlExpired(browser.arl))) {
        setDeezerSession(prev => (prev && prev.arl === browser.arl ? { ...prev, expired: true } : prev));
      }
      return;
    }
    try {
      const account = await fetchAccountDeezerSession();
      if (account === undefined) {
        setDeezerSession(readBrowserDeezerSession());
        return;
      }
      if (account) {
        setDeezerSession(account);
        return;
      }
      const browser = adoptBrowserArl ? readBrowserDeezerSession() : null;
      if (browser?.arl) {
        const res = await linkDeezerArl(browser.arl);
        if (res.ok && res.saved) {
          writeBrowserDeezerSession(null);
          setDeezerSession({ isLinked: true, arl: browser.arl, user: res.user, linkedAt: res.linkedAt });
          return;
        }
      }
      setDeezerSession(null);
    } catch (err) {
      console.warn('Could not load the Deezer link for this account:', err);
    }
  };
  const [playerState, setPlayerState] = useState<PlayerState>(playerService.getState());

  useEffect(() => {
    if (deezerSession?.arl) {
      playerService.setArl(deezerSession.arl);
    } else {
      playerService.setArl('');
    }
  }, [deezerSession]);

  useEffect(() => {
    const unsub = playerService.subscribe(setPlayerState);
    return unsub;
  }, []);

  const isDlinked = Boolean(deezerSession?.isLinked && deezerSession?.arl);
  // Recently Played stays out of the library until a Deezer ARL is connected
  const showRecentlyPlayedRef = useRef(isDlinked);
  showRecentlyPlayedRef.current = isDlinked;

  /** Signed in, signed out or switched account: reload what belongs to the account. */
  /**
   * Shows the tab set of whoever is now using the app: an account's tabs, or the signed-out browser's.
   * The first time (tabs saved before this existed) the tabs on screen are kept for whoever it is.
   */
  const pendingTabShowRef = useRef<string | null>(null);
  const switchTabsOwner = (user: AuthUserInfo | null, authenticated: boolean) => {
    const owner = authenticated && user?.id ? `u:${user.id}` : 'local';
    const prevOwner = tabsOwnerRef.current;
    if (prevOwner === owner) return;
    try {
      localStorage.setItem('fmsort_workspaces_owner', owner);
    } catch {}
    tabsOwnerRef.current = owner;
    if (prevOwner === null) return;
    let tabs: Workspace[] = [];
    let active = '';
    try {
      localStorage.setItem(`fmsort_workspaces::${prevOwner}`, JSON.stringify(workspaces));
      localStorage.setItem(`fmsort_active_workspace_id::${prevOwner}`, activeWorkspaceIdRef.current);
      const saved = JSON.parse(localStorage.getItem(`fmsort_workspaces::${owner}`) || '[]');
      if (Array.isArray(saved)) tabs = ensureUniqueTabIds(normalizeTabOrder(saved.filter(w => w && typeof w.id === 'string')));
      active = localStorage.getItem(`fmsort_active_workspace_id::${owner}`) || '';
    } catch {}
    if (tabs.length === 0) tabs = [makeWorkspace('')];
    const activeTab = tabs.find(w => w.id === active) || tabs[0]!;
    setWorkspaces(tabs);
    setClosedTabs([]);
    activeWorkspaceIdRef.current = activeTab.id;
    setActiveWorkspaceId(activeTab.id);
    // Opening the app: the address decides the page (a profile address opens in its own tab once loaded)
    if (!tabsReadyRef.current) return;
    // Signing in or out mid-session: leave the last library's page; the tab's own page shows once this one loads
    setPublicProfileSlug('');
    isMediaModeRef.current = false;
    setIsMediaMode(false);
    isProfileModeRef.current = false;
    setIsProfileMode(false);
    activeNodeIdRef.current = activeTab.nodeId && !isNonLibraryPageId(activeTab.nodeId) ? activeTab.nodeId : '';
    pendingTabShowRef.current = activeTab.id;
  };

  const handleAuthChange = async ({
    user,
    authenticated,
    profile,
  }: {
    user: AuthUserInfo | null;
    authenticated: boolean;
    profile?: LocalProfileData;
  }) => {
    // Taste, friends' ratings, profiles, picks and unread counts were the last viewer's
    viewerChanged();
    switchTabsOwner(user, authenticated);
    setAuthUser(user);
    setAuthAuthenticated(authenticated);
    if (profile) {
      setLocalProfileCustom(profile);
      writeStoredProfile(ACCOUNT_PROFILE_KEY, profile);
    } else if (!authenticated) {
      writeStoredProfile(ACCOUNT_PROFILE_KEY, null);
      setLocalProfileCustom(readStoredProfile(LOCAL_PROFILE_KEY));
    }
    if (!authRequired || authenticated) {
      dirtyRateSettingKeysRef.current.clear();
      dykStatsDirtyRef.current = false;
      await loadDeezerSession(authenticated);
      await loadTree();
      await loadSettings();
      showToast(authenticated && user ? `Signed in as ${user.displayName}` : 'Signed out');
    }
  };

  const handleLinkArl = async (arl: string): Promise<{ ok: boolean; error?: string }> => {
    showToast('Connecting Deezer subscriber session...');
    try {
      const res = await linkDeezerArl(arl);
      if (res.ok && res.user) {
        const session: DeezerSession = {
          isLinked: true,
          arl: arl.trim(),
          user: res.user,
          linkedAt: res.linkedAt || new Date().toISOString(),
        };
        setDeezerSession(session);
        // Saved to the account on the server; only a signed-out browser keeps its own copy
        if (!res.saved) writeBrowserDeezerSession(session);
        playerService.setArl(arl.trim());
        showToast(`Linked Deezer as ${res.user.name} (${res.user.subscriptionType})`);
        return { ok: true };
      } else {
        const err = res.error || 'Failed to verify ARL cookie with Deezer';
        showToast(err);
        return { ok: false, error: err };
      }
    } catch (e: any) {
      const msg = e?.message || 'Error communicating with server';
      showToast(msg);
      return { ok: false, error: msg };
    }
  };

  const handleUnlinkDeezer = async () => {
    if (authAuthenticated) {
      try {
        await unlinkAccountDeezer();
      } catch (err) {
        console.warn('Could not remove the Deezer ARL from the account:', err);
        return;
      }
    } else {
      writeBrowserDeezerSession(null);
    }
    playerService.stop();
    playerService.setArl('');
    setDeezerSession(null);
    showToast('Deezer account unlinked');
  };

  const markDeezerArlExpired = () => {
    setDeezerSession(prev => (prev && !prev.expired ? { ...prev, expired: true } : prev));
  };
  const [statusEnabled, setStatusEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('fmsort_status_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [completedAlbumKeys, setCompletedAlbumKeys] = useState<Set<string>>(() => {
    try {
      const stored = localStorage.getItem('fmsort_completed_album_keys');
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch {
      return new Set();
    }
  });

  // Per-folder Album Completion Mode state
  const [completionFolderIds, setCompletionFolderIds] = useState<Set<string>>(() => {
    try {
      const stored = localStorage.getItem('fmsort_completion_folder_ids');
      return stored ? new Set(JSON.parse(stored)) : new Set();
    } catch {
      return new Set();
    }
  });

  // Custom Interface & Behavior Settings
  const [appSettings, setAppSettings] = useState<AppCustomSettings>(() => {
    try {
      const savedScale = localStorage.getItem('fmsort_rate_scale');
      const rateScale: RateScale =
        savedScale === '10pt' || savedScale === '100pt' ? savedScale : '5stars';
      return {
        lockFloatingElements: localStorage.getItem('fmsort_lock_floating') === 'true',
        disableWorkspaces: localStorage.getItem('fmsort_disable_workspaces') === 'true',
        disableMusicPreviews: localStorage.getItem('fmsort_disable_previews') === 'true',
        disableDiscovery: localStorage.getItem('fmsort_disable_discovery') === 'true',
        disableContextMenu: localStorage.getItem('fmsort_disable_context_menu') === 'true',
        enableDidYouKnow: localStorage.getItem('fmsort_enable_did_you_know') !== 'false',
        syncDeezerRecentlyPlayed: localStorage.getItem('fmsort_sync_deezer_recently_played') === 'true',
        rateModeEnabled: localStorage.getItem('fmsort_rate_mode_enabled') !== 'false',
        rateScale,
        rateShowCriteria: localStorage.getItem('fmsort_rate_show_criteria') !== 'false',
        rateAutoShowColumns: localStorage.getItem('fmsort_rate_auto_show_columns') !== 'false',
      };
    } catch {
      return {
        lockFloatingElements: false,
        disableWorkspaces: false,
        disableMusicPreviews: false,
        disableDiscovery: false,
        disableContextMenu: false,
        enableDidYouKnow: true,
        syncDeezerRecentlyPlayed: false,
        rateModeEnabled: true,
        rateScale: '5stars',
        rateShowCriteria: true,
        rateAutoShowColumns: true,
      };
    }
  });
  const appSettingsRef = useRef(appSettings);
  appSettingsRef.current = appSettings;

  const dirtyRateSettingKeysRef = useRef<Set<keyof AppCustomSettings>>(new Set());

  const handleUpdateAppSetting = useCallback(<K extends keyof AppCustomSettings>(key: K, val: AppCustomSettings[K]) => {
    setAppSettings(prev => {
      const next = { ...prev, [key]: val };
      try {
        const keyMap: Record<keyof AppCustomSettings, string> = {
          lockFloatingElements: 'fmsort_lock_floating',
          disableWorkspaces: 'fmsort_disable_workspaces',
          disableMusicPreviews: 'fmsort_disable_previews',
          disableDiscovery: 'fmsort_disable_discovery',
          disableContextMenu: 'fmsort_disable_context_menu',
          enableDidYouKnow: 'fmsort_enable_did_you_know',
          syncDeezerRecentlyPlayed: 'fmsort_sync_deezer_recently_played',
          rateModeEnabled: 'fmsort_rate_mode_enabled',
          rateScale: 'fmsort_rate_scale',
          rateShowCriteria: 'fmsort_rate_show_criteria',
          rateAutoShowColumns: 'fmsort_rate_auto_show_columns',
        };
        localStorage.setItem(keyMap[key], String(val));
      } catch {}
      return next;
    });

    if (
      key === 'rateModeEnabled' ||
      key === 'rateScale' ||
      key === 'rateShowCriteria' ||
      key === 'rateAutoShowColumns'
    ) {
      dirtyRateSettingKeysRef.current.add(key);
      saveSettings({ [key]: val } as any).catch(err => {
        console.warn('Failed to persist Rate Mode setting to database:', err);
      });
    }
  }, []);

  // Track list filters (format, year, missing fields) from the table's Filter menu; reset per page like the search.
  const [trackFilters, setTrackFilters] = useState<TrackFilters>(EMPTY_TRACK_FILTERS);
  const trackFiltersActive = activeFilterCount(trackFilters) > 0;
  // The track tables fit their columns to the width they get (see services/trackListLayout).
  const [trackTableSizeRef, trackTableSize] = useElementSize({ w: 0, h: 0 });
  const [readOnlyTableSizeRef, readOnlyTableSize] = useElementSize({ w: 0, h: 0 });

  // Rate Mode State
  const [rateFilter, setRateFilter] = useState<RateFilter>('all');
  const [rateMenuOpen, setRateMenuOpen] = useState(false);
  const [reviewNodeTarget, setReviewNodeTarget] = useState<LibraryNode | null>(null);
  const [reviewTrackTarget, setReviewTrackTarget] = useState<Track | null>(null);
  /** Rate mode note popup, opened from the note icon beside the Standout flame. */
  const [noteTarget, setNoteTarget] = useState<{
    subject: NoteSubject;
    anchor: DOMRect;
    readOnly: boolean;
    trackId?: number;
    nodeId?: string;
  } | null>(null);
  const [, setHeroMdCopied] = useState(false);

  useEffect(() => {
    setRateFilter('all');
  }, [activeNodeId, appSettings.rateModeEnabled]);

  // "Did You Know?" Taste Notification & Drawer (WIP)
  const [{ history: dykHistory, index: dykHistoryIdx }, setDykHistoryState] = useState<{
    history: DidYouKnowFact[];
    index: number;
  }>({ history: [], index: -1 });
  const [dykToastOpen, setDykToastOpen] = useState(false);
  const [dykDrawerOpen, setDykDrawerOpen] = useState(false);
  const [dykLoading, setDykLoading] = useState(false);
  const dykSeenKeysRef = useRef<Set<string>>(new Set());
  const dykAutoTriggeredRef = useRef(false);
  const dykStatsDirtyRef = useRef(false);
  const [dykStats, setDykStats] = useState<DidYouKnowStats>(() => {
    try {
      const raw = localStorage.getItem('fmsort_dyk_stats');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            knewCount: Number(parsed.knewCount) || 0,
            learnedCount: Number(parsed.learnedCount) || 0,
            streak: Number(parsed.streak) || 0,
            bestStreak: Number(parsed.bestStreak) || 0,
            answers: parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {},
          };
        }
      }
    } catch {}
    return { knewCount: 0, learnedCount: 0, streak: 0, bestStreak: 0, answers: {} };
  });

  const activeDykFact = dykHistoryIdx >= 0 ? (dykHistory[dykHistoryIdx] ?? null) : null;


  const triggerDidYouKnow = useCallback(
    async (options?: { openDrawer?: boolean }) => {
      if (tree.length === 0 || dykLoading) return;
      setDykLoading(true);
      try {
        let fact = await generateDidYouKnowFact(tree, dykSeenKeysRef.current);
        if (!fact && dykSeenKeysRef.current.size > 0) {
          dykSeenKeysRef.current.clear();
          fact = await generateDidYouKnowFact(tree, dykSeenKeysRef.current);
        }
        if (!fact) return;
        window.clearTimeout(dykTimerRef.current);
        dykSeenKeysRef.current.add(fact.key);
        setDykHistoryState(prev => {
          const next = [...prev.history.slice(-19), fact];
          return { history: next, index: next.length - 1 };
        });
        if (options?.openDrawer) {
          setDykDrawerOpen(true);
          setDykToastOpen(false);
        } else if (!dykDrawerOpen) {
          setDykToastOpen(true);
        }
      } catch (err) {
        console.warn('DidYouKnow generation failed:', err);
      } finally {
        setDykLoading(false);
      }
    },
    [tree, dykLoading, dykDrawerOpen]
  );

  // The card comes and goes on its own: it slips away when its time is up, then a new one turns up a little
  // later. "Not now" holds them off for longer; reading one in full earns a short break.
  const DYK_FIRST_MS = 6_000;
  const DYK_AFTER_EXPIRE_MS = () => 120_000 + Math.round(Math.random() * 120_000); // 2–4 min
  const DYK_AFTER_DISMISS_MS = 10 * 60_000;
  const DYK_AFTER_READ_MS = 3 * 60_000;
  const dykTimerRef = useRef<number | undefined>(undefined);
  const triggerDidYouKnowRef = useRef(triggerDidYouKnow);
  triggerDidYouKnowRef.current = triggerDidYouKnow;
  const dykAllowedRef = useRef(false);
  dykAllowedRef.current = appSettings.enableDidYouKnow;
  const dykDrawerOpenRef = useRef(dykDrawerOpen);
  dykDrawerOpenRef.current = dykDrawerOpen;
  const scheduleDyk = useCallback((delayMs: number) => {
    window.clearTimeout(dykTimerRef.current);
    dykTimerRef.current = window.setTimeout(() => {
      if (!dykAllowedRef.current || dykDrawerOpenRef.current) return;
      // Away from the tab: wait, so the card is there when you come back rather than gone unseen
      if (document.hidden) {
        scheduleDyk(30_000);
        return;
      }
      void triggerDidYouKnowRef.current();
    }, delayMs);
  }, []);
  useEffect(() => () => window.clearTimeout(dykTimerRef.current), []);

  useEffect(() => {
    if (!appSettings.enableDidYouKnow) {
      setDykToastOpen(false);
      window.clearTimeout(dykTimerRef.current);
    }
  }, [appSettings.enableDidYouKnow]);

  useEffect(() => {
    if (
      dykAutoTriggeredRef.current ||
      !appSettings.enableDidYouKnow ||
      loading ||
      tree.length === 0
    ) {
      return;
    }
    dykAutoTriggeredRef.current = true;
    scheduleDyk(DYK_FIRST_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appSettings.enableDidYouKnow, loading, tree.length]);

  // PWA Install State & Event Handlers
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isAppInstalled, setIsAppInstalled] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return (
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as any).standalone === true ||
        document.referrer.includes('android-app://')
      );
    }
    return false;
  });

  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    const handleAppInstalled = () => {
      setIsAppInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallApp = useCallback(async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choiceResult = await deferredPrompt.userChoice;
      if (choiceResult?.outcome === 'accepted') {
        setIsAppInstalled(true);
      }
      setDeferredPrompt(null);
    } else {
      void alertDialog({
        title: 'Install Yama',
        message:
          '• Safari (macOS / iOS): click "Share", then "Add to Dock" or "Add to Home Screen".\n• Chrome / Edge: click the "Install" icon in the address bar, or Menu > Save and Share > Install Yama.\n\nThe app runs standalone with offline caching.',
        confirmLabel: 'Got it',
      });
    }
  }, [deferredPrompt]);

  // Dock tray drop target state (for opening dropped items into new workspace)
  const [isDockTrayDropTarget, setIsDockTrayDropTarget] = useState(false);
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const [addMusicMenuOpen, setAddMusicMenuOpen] = useState(false);
  const [heroMoreMenuOpen, setHeroMoreMenuOpen] = useState(false);
  const [heroBackdrop, setHeroBackdrop] = useState<string | null>(null);
  const [syncingTracklist, setSyncingTracklist] = useState(false);
  const [deduplicatingAlbumState, setDeduplicatingAlbumState] = useState(false);
  const [artistProfile, setArtistProfile] = useState<ArtistProfileData | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [discoverNode, setDiscoverNode] = useState<LibraryNode | null>(null);
  /** Discover pages seen this session, so browser Back can reopen them. */
  const discoverPagesRef = useRef(new Map<string, LibraryNode>());
  /** How many in-app steps the current browser history entry is from where this visit started. */
  const navDepthRef = useRef<number>(typeof window !== 'undefined' && typeof window.history.state?.depth === 'number' ? window.history.state.depth : 0);
  const [savingDiscover, setSavingDiscover] = useState(false);
  const [editingLocalProfile, setEditingLocalProfile] = useState(false);
  const pendingProfileEditRef = useRef(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  /** A line on the splash after leaving (an account deleted). */
  const [splashNotice, setSplashNotice] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  // 'checking' covers the app for a new visitor until we know whether they are signed in
  const [splash, setSplash] = useState<'checking' | 'open' | 'closed'>(() => (hasSeenSplash() ? 'closed' : 'checking'));
  const [authRequired, setAuthRequired] = useState(false);
  const [authAuthenticated, setAuthAuthenticated] = useState(false);
  const authAuthenticatedRef = useRef(authAuthenticated);
  authAuthenticatedRef.current = authAuthenticated;
  // The profile page is for accounts only: once we know nobody is signed in, it is hidden
  const [authChecked, setAuthChecked] = useState(false);
  const profileHiddenRef = useRef(false);
  profileHiddenRef.current = authChecked && !authAuthenticated;
  const [authUser, setAuthUser] = useState<AuthUserInfo | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [localProfileCustom, setLocalProfileCustom] = useState<LocalProfileData | null>(
    () => readStoredProfile(ACCOUNT_PROFILE_KEY) ?? readStoredProfile(LOCAL_PROFILE_KEY)
  );
  const localProfile = useMemo<LocalProfileData>(() => {
    const defaults = getDefaultLocalProfile(deezerSession);
    if (!localProfileCustom) return defaults;
    return {
      displayName: localProfileCustom.displayName || defaults.displayName,
      handle: localProfileCustom.handle || defaults.handle,
      bio: localProfileCustom.bio ?? '',
      location: localProfileCustom.location ?? '',
      avatarUrl: localProfileCustom.avatarUrl || defaults.avatarUrl,
      website: localProfileCustom.website ?? '',
      accentColor: localProfileCustom.accentColor || '#38bdf8',
    };
  }, [localProfileCustom, deezerSession]);
  const profileAccentColor = localProfile.accentColor || '#38bdf8';
  const profileLibraryNodes = useMemo(
    () => tree.filter(n => !isSystemNode(n.id)),
    [tree]
  );
  const profileLibraryTracks = useMemo(
    () => profileLibraryNodes.flatMap(n => flattenTracks(n)),
    [profileLibraryNodes]
  );
  const indexData = useIndexData(profileLibraryNodes, profileLibraryTracks);
  // A closed library window reopens unrolled
  useEffect(() => {
    if (!treeDropdownOpen) setLibShaded(false);
  }, [treeDropdownOpen]);
  // The library window exists only while the library is detached; attached, it lives in the Index
  useEffect(() => {
    if (libraryDetached) {
      setLibPanelView('index');
    } else {
      setTreeDropdownOpen(false);
    }
  }, [libraryDetached]);
  // Signing in closes the sign-in window (the account itself lives in Index › Account)
  useEffect(() => {
    if (authAuthenticated) setAuthModalOpen(false);
  }, [authAuthenticated]);
  // Only a floating window rolls up; docking unrolls it
  useEffect(() => {
    if (libDockSide !== 'floating') setLibShaded(false);
  }, [libDockSide]);
  useEffect(() => {
    if (isIndexSidebar) setIndexShaded(false);
  }, [isIndexSidebar]);
  const profileCoverMosaic = useMemo(() => {
    const seen = new Set<string>();
    const covers: string[] = [];
    const walk = (nodes: LibraryNode[]) => {
      for (const n of nodes) {
        if (covers.length >= 8) return;
        const c = n.cover_url?.trim();
        if (c && c !== '—' && !isCrateArtUrl(c) && !seen.has(c)) {
          seen.add(c);
          covers.push(c);
        }
        for (const tr of n.tracks || []) {
          if (covers.length >= 8) return;
          const tc = tr.cover_url?.trim();
          if (tc && tc !== '—' && !seen.has(tc)) {
            seen.add(tc);
            covers.push(tc);
          }
        }
        if (n.children && n.children.length > 0) walk(n.children);
      }
    };
    walk(profileLibraryNodes);
    return covers;
  }, [profileLibraryNodes]);
  const profileLibraryStats = useMemo<LocalProfileStats>(() => {
    let crateCount = 0;
    let albumCount = 0;
    const walk = (nodes: LibraryNode[]) => {
      for (const n of nodes) {
        crateCount++;
        if (n.type === 'Album') albumCount++;
        if (n.children && n.children.length > 0) walk(n.children);
      }
    };
    walk(profileLibraryNodes);
    return {
      rootCrateCount: profileLibraryNodes.length,
      crateCount,
      albumCount,
      trackCount: profileLibraryTracks.length,
      runtime: fmtTotalRuntime(profileLibraryTracks),
      ratedCount: profileLibraryTracks.filter(t => isRated(t.rating)).length,
      standoutsCount: profileLibraryTracks.filter(t => Boolean(t.is_pick)).length,
    };
  }, [profileLibraryNodes, profileLibraryTracks]);
  const localProfileNode = useMemo<LibraryNode>(
    () => ({
      id: LOCAL_PROFILE_NODE_ID,
      parent_id: null,
      type: 'Profile',
      name: localProfile.displayName,
      sort_order: 0,
      cover_url: localProfile.avatarUrl || deezerSession?.user?.picture || '',
      children: profileLibraryNodes,
      tracks: [],
    }),
    [localProfile.displayName, localProfile.avatarUrl, deezerSession?.user?.picture, profileLibraryNodes]
  );
  const handleShufflePlayProfileLibrary = () => {
    if (profileLibraryTracks.length === 0) return;
    const pool = [...profileLibraryTracks];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pool[i];
      const swap = pool[j];
      if (tmp && swap) {
        pool[i] = swap;
        pool[j] = tmp;
      }
    }
    const first = pool[0];
    if (first) {
      playerService.playTrack(first, pool, deezerSession?.arl);
      showToast(`Shuffling ${pool.length} tracks`);
    }
  };
  const handleCopyProfileCard = () => {
    const md = generateProfileMarkdown(localProfile, profileLibraryStats, profileLibraryNodes, appSettings.rateScale);
    navigator.clipboard.writeText(md);
    showToast('Copied profile summary');
  };
  const filterInputRef = useRef<HTMLInputElement>(null);

  const [isSyncingHistory, setIsSyncingHistory] = useState(false);

  // Share is an Index subpage (Index › Share "…"); this keeps the Index header's title in step with it
  useShareRequest();
  // …and with a former modal's subpage title
  const indexSubpages = useIndexSubpage();
  const handleOpenShare = (target: ShareTarget) => openShareModal(target);

  const handleOpenShareTrack = (track: Track) => {
    handleOpenShare({
      type: 'track',
      title: track.t,
      artist: track.a,
      album: track.al,
      isrc: track.isrc,
      mb: track.mb,
      cover_url: track.cover_url,
      year: track.y,
    });
  };

  // Custom Context Menu State
  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    isOpen: false,
    x: 0,
    y: 0,
    target: null,
  });

  // Toast notifications disabled
  const showToast = (_msg: string) => {};

  // Your profile is edited in place on its overview tab (no window): this saves what the editor holds
  const profileEditor: OverviewEditor = {
    active: editingLocalProfile,
    profile: localProfile,
    isAccount: authAuthenticated,
    fallbackAvatar: deezerSession?.user?.picture,
    onClose: () => setEditingLocalProfile(false),
    onSave: async (draft, layout) => {
      const next: LocalProfileData = {
        displayName: draft.displayName.trim() || 'My Library',
        handle: draft.handle.trim().replace(/^@+/, '') || 'selector',
        bio: draft.bio.trim(),
        location: draft.location.trim(),
        avatarUrl: draft.avatarUrl.trim(),
        website: draft.website.trim(),
        accentColor: draft.accentColor || '#38bdf8',
      };
      // An account's profile is saved first: a refused username must not look saved
      const saved = await saveAccountProfile(next);
      const kept = saved || next;
      setLocalProfileCustom(kept);
      writeStoredProfile(authAuthenticated ? ACCOUNT_PROFILE_KEY : LOCAL_PROFILE_KEY, kept);
      if (saved) {
        setAuthUser(prev =>
          prev ? { ...prev, displayName: saved.displayName, avatarUrl: saved.avatarUrl, username: saved.handle || prev.username } : prev
        );
      }
      // How the profile is arranged is kept with the account
      const savedLayout = authAuthenticated ? (await saveProfileLayout(layout)).layout : normalizeLayout(layout);
      return savedLayout;
    },
  };

  // Universal drag & drop state (tracks, folders, albums, artists)
  const [draggingTrackIds, setDraggingTrackIds] = useState<number[]>([]);
  const [draggingNodeIds, setDraggingNodeIds] = useState<string[]>([]);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dropTargetNodeId, setDropTargetNodeId] = useState<string | null>(null);

  // Multi-item selection state for containers (artists, albums, folders)
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());

  const hasSelectionActions = selectedTrackIds.size > 0 || selectedNodeIds.size > 0;

  const setSelectedNodeId = (id: string | null) => {
    if (!id) {
      setSelectedNodeIds(new Set());
    } else {
      setSelectedNodeIds(new Set([id]));
    }
  };

  const selectedNodeId = useMemo(() => {
    return selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null;
  }, [selectedNodeIds]);

  const dockAt = placeDock(wsDrawerPosition, dockSize, drawerArea);
  const isLibWindowOpen = treeDropdownOpen && libDockSide === 'floating';
  // In bar mode the actions sit where the floating dock would be
  const actionsAt = isWsBar
    ? {
        side: 'above' as const,
        x: drawerArea.left + MARGIN,
        y: drawerArea.bottom - MARGIN - actionsSize.h,
      }
    : placeActions(dockAt, dockSize, actionsSize, drawerArea, isLibWindowOpen && !menuPosition);

  // The library hangs off the dock (plus the action bar when that is stacked on it), or off the bar
  const [wsBarEdges, setWsBarEdges] = useState({ left: 0, top: 0, bottom: 0 });
  useLayoutEffect(() => {
    if (!isWsBar || !wsBarSlot) return;
    const rect = wsBarSlot.getBoundingClientRect();
    setWsBarEdges({ left: rect.left, top: rect.top, bottom: rect.bottom });
  }, [isWsBar, wsBarSlot, isLibWindowOpen, indexMode, windowSize, activeNodeId]);

  const actionsOnDock = hasSelectionActions && !isWsBar && actionsAt.side !== 'beside';
  const drawerHangArea =
    isWsBar && hasSelectionActions ? { ...drawerArea, bottom: actionsAt.y - GAP + EDGE } : drawerArea;
  const drawerAnchor = isWsBar
    ? { x: wsBarEdges.left + GAP, top: 0, bottom: Math.max(0, Math.min(wsBarEdges.bottom, windowSize.h / 2)) }
    : {
        x: dockAt.x,
        top: actionsOnDock && actionsAt.side === 'above' ? actionsAt.y : dockAt.y,
        bottom:
          actionsOnDock && actionsAt.side === 'below'
            ? actionsAt.y + actionsSize.h
            : dockAt.y + dockSize.h,
      };
  const libAt = placeLibrary(
    menuPosition,
    { w: libWidth, h: libShaded && menuPosition ? libShadeHeight : userLibHeight ?? contentLibHeight },
    !menuPosition ? drawerHangArea : drawerArea,
    drawerAnchor
  );
  // The Index hangs off the same anchor (beside the library window when that hangs there too). Its height
  // is its own content's, up to the room on its side: only the side and the room are worked out here.
  const INDEX_WIDTH = Math.min(LIBRARY_WIDTH, windowSize.w - 2 * EDGE);
  const indexBesideLibrary = isLibWindowOpen && !menuPosition;
  // Beside the library: to its right, or to its left when the right has no room
  const indexAnchorX = !indexBesideLibrary
    ? drawerAnchor.x
    : libAt.x + libWidth + GAP + INDEX_WIDTH <= drawerArea.right - EDGE || libAt.x - GAP - INDEX_WIDTH < drawerArea.left + EDGE
      ? libAt.x + libWidth + GAP
      : libAt.x - GAP - INDEX_WIDTH;
  const indexPlacement = placeLibrary(
    null,
    { w: INDEX_WIDTH, h: 420 },
    drawerHangArea,
    { ...drawerAnchor, x: indexAnchorX }
  );
  const indexRoom = Math.max(
    120,
    indexPlacement.side === 'above'
      ? drawerAnchor.top - GAP - drawerHangArea.top - EDGE
      : drawerHangArea.bottom - EDGE - drawerAnchor.bottom - GAP
  );
  // The library window is free-floating too: the first time it opens beside the dock, fix it there
  useEffect(() => {
    if (treeDropdownOpen && libDockSide === 'floating' && !menuPosition) {
      setMenuPosition({ x: libAt.x, y: libAt.y });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeDropdownOpen, libDockSide, menuPosition]);
  // Where the Index first opens (beside the dock); after that it is free-floating at indexPos
  indexDefaultPosRef.current = {
    x: indexPlacement.x,
    y:
      indexPlacement.side === 'above'
        ? Math.max(drawerArea.top + EDGE, drawerAnchor.top - GAP - Math.min(420, indexRoom))
        : drawerAnchor.bottom + GAP,
  };
  const indexAtRaw = indexPos ?? indexDefaultPosRef.current;
  const indexAt = {
    x: Math.round(Math.max(EDGE, Math.min(indexAtRaw.x, windowSize.w - INDEX_WIDTH - EDGE))),
    y: Math.round(Math.max(EDGE, Math.min(indexAtRaw.y, windowSize.h - (indexShaded ? indexShadeHeight + EDGE : 120)))),
  };

  // Keep workspace selection popup attached cleanly to workspace drawer wherever it is moved
  useLayoutEffect(() => {
    if (!workspacePickerOpen || !workspaceAddContainerRef.current) return;

    const btn = workspaceAddContainerRef.current.getBoundingClientRect();
    const roomAbove = btn.top - GAP - 10;
    const roomBelow = windowSize.h - btn.bottom - GAP - 10;
    const openBelow = roomAbove < 440 && roomBelow > roomAbove;
    const width = Math.min(340, windowSize.w - 20);
    setPickerPosition({
      openBelow,
      width,
      maxHeight: Math.min(440, openBelow ? roomBelow : roomAbove),
      offsetX: clampToArea({ x: btn.left, y: 0 }, { w: width, h: 0 }, drawerArea).x - btn.left,
    });
  }, [
    workspacePickerOpen,
    dockAt.x,
    dockAt.y,
    isWsBar,
    windowSize,
    drawerArea.left,
    drawerArea.right,
  ]);

  const [menuSearch, setMenuSearch] = useState('');

  const slashTapTimeoutRef = useRef<any>(null);
  const lastSlashTapTimeRef = useRef<number>(0);
  const addMusicRef = useRef<HTMLDivElement>(null);
  const heroMoreRef = useRef<HTMLDivElement>(null);
  const [isMcActive, setIsMcActive] = useState(false);
  const [mcWidth, setMcWidth] = useState(0);
  const columnMenuRef = useRef<HTMLTableHeaderCellElement>(null);
  const lastSelectedNodeIdRef = useRef<string | null>(null);
  const lastSelectedTrackIdRef = useRef<number | null>(null);

  const navigateToMedia = (pushHistory = true) => {
    setPublicProfileSlug('');
    isMediaModeRef.current = true;
    setIsMediaMode(true);
    isProfileModeRef.current = false;
    setIsProfileMode(false);
    setSelectedTrackIds(new Set());
    setSelectedNodeIds(new Set());
    if (!isMenuPinnedRef.current && libDockSide === 'floating') {
      setTreeDropdownOpen(false);
    }
    // The Index is a pinned floating drawer: it stays open while you navigate
    if (pushHistory) {
      window.history.pushState(
        { inMedia: true, workspaceId: activeWorkspaceIdRef.current, time: Date.now(), depth: ++navDepthRef.current },
        '',
        getAppRootPathname()
      );
    }
  };

  /** Live, or one show by its id: a page of its own in the main area. */
  const navigateToLive = (target = 'home', pushHistory = true) => {
    if (pushHistory && hasUnsavedChanges()) {
      guardUnsaved(() => navigateToLive(target, pushHistory));
      return;
    }
    if (pushHistory && livePageRef.current === target) return;
    setPublicProfileSlugState('');
    isMediaModeRef.current = false;
    setIsMediaMode(false);
    isProfileModeRef.current = false;
    setIsProfileMode(false);
    livePageRef.current = target;
    // A show opened afresh starts at its top; Back keeps where you were
    if (pushHistory && target !== 'home') delete pageScrollRef.current.live[target];
    setLivePage(target);
    setSelectedTrackIds(new Set());
    setSelectedNodeIds(new Set());
    if (!isMenuPinnedRef.current && libDockSide === 'floating') setTreeDropdownOpen(false);
    if (pushHistory) {
      window.history.pushState(
        { livePage: target, workspaceId: activeWorkspaceIdRef.current, time: Date.now(), depth: ++navDepthRef.current },
        '',
        target === 'home' ? '/live' : livePath(target)
      );
    }
  };

  const navigateToProfile = (pushHistory = true) => {
    if (profileHiddenRef.current) return;
    setPublicProfileSlug('');
    isMediaModeRef.current = false;
    setIsMediaMode(false);
    isProfileModeRef.current = true;
    setIsProfileMode(true);
    activeNodeIdRef.current = LOCAL_PROFILE_NODE_ID;
    setActiveNodeId(LOCAL_PROFILE_NODE_ID);
    setSelectedTrackIds(new Set());
    setSelectedNodeIds(new Set());
    lastSelectedNodeIdRef.current = null;
    if (!isMenuPinnedRef.current && libDockSide === 'floating') {
      setTreeDropdownOpen(false);
    }
    // The Index is a pinned floating drawer: it stays open while you navigate
    if (pushHistory) {
      const targetUrl = getProfilePathname();
      window.history.pushState(
        { nodeId: LOCAL_PROFILE_NODE_ID, inProfile: true, workspaceId: activeWorkspaceIdRef.current, time: Date.now(), depth: ++navDepthRef.current },
        '',
        targetUrl
      );
    }
  };

  // Signed out (or just signed out): leave your profile for the library, and drop /profile from the address
  useEffect(() => {
    if (!authChecked || authAuthenticated) return;
    if (!isProfileModeRef.current && !isProfileNode(activeNodeIdRef.current)) return;
    const fallback = findNodeById(tree, workspaces.find(w => w.id === activeWorkspaceIdRef.current)?.nodeId || '') || tree[0];
    if (!fallback) {
      if (!loading) {
        isProfileModeRef.current = false;
        setIsProfileMode(false);
      }
      return;
    }
    selectNode(fallback, false, { exitProfileMode: true });
    if (isProfilePathname(window.location.pathname)) window.history.replaceState({ ...(window.history.state || {}), nodeId: fallback.id, inProfile: false }, '', '/');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authChecked, authAuthenticated, tree, loading, isProfileMode, activeNodeId]);

  const selectNode = (
    node: LibraryNode,
    pushHistory = true,
    options?: { exitProfileMode?: boolean; keepProfileMode?: boolean }
  ) => {
    // Unsaved profile edits: ask before leaving the page
    if (!isProfileNode(node.id) && hasUnsavedChanges()) {
      guardUnsaved(() => selectNode(node, pushHistory, options));
      return;
    }
    if (isProfileNode(node.id)) {
      navigateToProfile(pushHistory);
      return;
    }
    setPublicProfileSlug('');

    if (isMediaModeRef.current) {
      isMediaModeRef.current = false;
      setIsMediaMode(false);
    }

    const isDiscover = node.id.startsWith('discover:');
    // Opening a crate leaves your profile, as any page change does in a tab. Staying "in profile" kept the
    // tab on Profile while a crate was on screen, outside the tab's history: a second, hidden workspace.
    // Only Back/Forward onto an old /profile entry still asks to stay (keepProfileMode).
    const nextInProfile = isDiscover ? false : options?.exitProfileMode ? false : Boolean(options?.keepProfileMode);

    if (nextInProfile !== isProfileModeRef.current) {
      isProfileModeRef.current = nextInProfile;
      setIsProfileMode(nextInProfile);
    }

    activeNodeIdRef.current = node.id;
    setActiveNodeId(node.id);
    if (node.id.startsWith('discover:album:') && (!node.tracks || node.tracks.length === 0)) {
      const albumId = node.id.replace('discover:album:', '');
      fetchDiscoverAlbumDetails(albumId).then(details => {
        if (details) {
          const loadedNode = discoverAlbumToNode(details);
          discoverPagesRef.current.set(node.id, loadedNode);
          setDiscoverNode(prev => {
            // One of this artist page's releases: fill it in place
            if (prev && prev.id.startsWith('discover:artist:') && prev.children.some(c => c.id === node.id)) {
              return {
                ...prev,
                children: prev.children.map(c => (c.id === node.id ? loadedNode : c)),
              };
            }
            // Moved on to another page while this loaded: leave that page alone
            if (activeNodeIdRef.current !== node.id) return prev;
            return loadedNode;
          });
        }
      });
    }

    const path = findNodePath(tree, node.id) || [];
    setOpenNodes(prev => {
      const next = { ...prev };
      for (const p of path) next[p.id] = true;
      return next;
    });
    if (node.id.startsWith('discover:')) discoverPagesRef.current.set(node.id, node);
    // Opening a crate is not selecting it: keyboard actions (Delete, E) must not hit the page you are on.
    setSelectedTrackIds(new Set());
    setSelectedNodeIds(new Set());
    lastSelectedNodeIdRef.current = node.id;
    if (!isMenuPinnedRef.current && libDockSide === 'floating') {
      setTreeDropdownOpen(false);
    }
    // The Index is a pinned floating drawer: it stays open while you navigate

    if (!nextInProfile) {
      setWorkspaces(prev => prev.map(ws => {
        if (ws.id === activeWorkspaceIdRef.current) {
          if (!pushHistory) {
            return { ...ws, nodeId: node.id };
          }
          const newHist = ws.history.slice(0, ws.historyIndex + 1);
          newHist.push(node.id);
          return { ...ws, nodeId: node.id, history: newHist, historyIndex: newHist.length - 1 };
        }
        return ws;
      }));
    }

    if (pushHistory) {
      const targetUrl = nextInProfile ? getProfilePathname() : getAppRootPathname();
      window.history.pushState(
        { nodeId: node.id, inProfile: nextInProfile, workspaceId: activeWorkspaceIdRef.current, time: Date.now(), depth: ++navDepthRef.current },
        '',
        targetUrl
      );
    }
  };

  // "Filter this page" belongs to the page: opening another crate starts unfiltered.
  useEffect(() => {
    setFilterText('');
    setTrackFilters(EMPTY_TRACK_FILTERS);
  }, [activeNodeId, isProfileMode, isMediaMode, livePage]);

  const activeNode = useMemo(() => {
    if (isProfileMode && (!activeNodeId || isProfileNode(activeNodeId))) {
      return localProfileNode;
    }
    if (!activeNodeId) {
      return tree.length > 0 ? tree[0] : null;
    }
    if (activeNodeId.startsWith('discover:')) {
      if (discoverNode && discoverNode.id === activeNodeId) {
        return discoverNode;
      }
      if (discoverNode && discoverNode.children) {
        const child = discoverNode.children.find(c => c.id === activeNodeId);
        if (child) return child;
      }
      // Not the Discover page in memory (nor one of its releases): the page itself as it was opened, never
      // the previous page, whose albums and tracks would show under the new title
      return discoverPagesRef.current.get(activeNodeId) || null;
    }
    return findNodeById(tree, activeNodeId) || (isProfileMode ? localProfileNode : (tree.length > 0 ? tree[0] : null));
  }, [tree, activeNodeId, discoverNode, isProfileMode, localProfileNode]);

  /** Artwork (or palette gradient) of the item on screen, for the blurred app-wide and dock backdrops. */
  const ambientStyle = useMemo<{ key: string; style: React.CSSProperties } | null>(() => {
    if (!activeNode || isMediaMode || livePage) return null;
    const cover = activeNode.cover_url?.trim();
    const art = heroBackdrop && activeNode.type !== 'Folder' ? heroBackdrop : cover && cover !== '—' ? cover : null;
    if (art) return { key: art, style: { backgroundImage: `url(${art})` } };
    const palette = getCratePalette(activeNode.name);
    return {
      key: `palette:${activeNode.name}`,
      style: { background: `linear-gradient(120deg, ${palette[1]} 0%, ${palette[2]} 100%)` },
    };
  }, [activeNode, isMediaMode, livePage, heroBackdrop]);

  const activePath = useMemo(() => {
    if (!activeNode) return [];
    if (isProfileMode) {
      if (isProfileNode(activeNode.id)) {
        return [localProfileNode];
      }
      return [localProfileNode, ...(findNodePath(tree, activeNode.id) || [])];
    }
    if (activeNode.id.startsWith('discover:')) {
      // A release of the Discover artist page in memory sits under it; anything else stands alone
      if (discoverNode && discoverNode.id !== activeNode.id && discoverNode.children.some(c => c.id === activeNode.id)) {
        return [discoverNode, activeNode];
      }
      return [activeNode];
    }
    return findNodePath(tree, activeNode.id) || [];
  }, [tree, activeNode, discoverNode, isProfileMode, localProfileNode]);

  // An artist page's Tracks tab also lists the artist's albums filed in other folders, the same set its
  // Discography tab shows (services/pageStats artistReleases). The rows are the real albums and tracks,
  // so editing, rating, moving and deleting act on them where they live.
  const artistElsewhere = useMemo(
    () =>
      activeNode && activeNode.type === 'Artist' && !activeNode.id.startsWith('discover:') && !isProfileMode
        ? artistReleases(activeNode, tree).elsewhere
        : [],
    [activeNode, tree, isProfileMode]
  );
  /** Folder each of those albums lives in, for the "in …" hint on its row. */
  const elsewhereFolder = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of artistElsewhere) map.set(a.id, (a.parent_id && findNodeById(tree, a.parent_id)?.name) || 'Library');
    return map;
  }, [artistElsewhere, tree]);
  const tableNode = useMemo(() => (activeNode ? withElsewhere(activeNode, artistElsewhere) : null), [activeNode, artistElsewhere]);

  const activeFlatTracks = useMemo(() => {
    if (!tableNode) return [];
    return flattenTracks(tableNode);
  }, [tableNode]);

  // The people you follow on this page: one summary call per page (components/social/pageSocial)
  const socialOnPages = useSocialOnPages();
  const socialOn = useSocialOn();
  const pageSocialScope = useMemo(() => {
    if (!socialOnPages || !authAuthenticated || !activeNode || isProfileMode) return null;
    const parent = activeNode.type === 'Album' && activeNode.parent_id ? findNodeById(tree, activeNode.parent_id) : null;
    return socialScopeFor(activeNode, activeFlatTracks, parent?.type === 'Artist' ? parent.name : '');
  }, [socialOnPages, authAuthenticated, activeNode, activeFlatTracks, isProfileMode, tree]);
  const pageSocial = usePageSocial(pageSocialScope, Boolean(pageSocialScope));

  // A Discover artist page lists all of the artist's work: every release's tracks are read from Yama's
  // catalogue in the background, three at a time, and appear as they arrive. Tracks and Discography read
  // the same releases. Nothing is fetched online here: a release the catalogue has no tracks for is shown
  // as missing tracks, for the healing jobs to fill. Tracklists are kept for the session.
  const discoverTracklists = useRef(new Map<string, { tracks: Track[]; cover: string }>());
  // Track rows show healed lengths, years and ISRCs: re-render when a batch of those arrives
  useHealVersion('details');
  const [discoverFill, setDiscoverFill] = useState<{ id: string; done: number; total: number } | null>(null);
  /** Releases on a Discover artist page that the catalogue holds no tracks for. */
  const [discoverMissing, setDiscoverMissing] = useState<Set<string>>(() => new Set());
  const tracklistNeed = (id: string): HealNeed => ({ kind: 'tracklist', album: id.replace('discover:album:', '') });
  const markMissing = (id: string) => {
    // Shown as missing tracks, and smart healing is asked to find them (server/heal/kinds/tracklist.ts)
    reportGap(tracklistNeed(id));
    setDiscoverMissing(prev => (prev.has(id) ? prev : new Set(prev).add(id)));
  };
  const discoverArtistId = discoverNode?.type === 'Artist' && activeNode?.id === discoverNode.id ? discoverNode.id : '';
  useEffect(() => {
    if (!discoverArtistId || !discoverNode) return;
    const albums = discoverNode.children.filter(c => c.id.startsWith('discover:album:'));
    const used = new Set<number>();
    for (const c of albums) for (const t of c.tracks || []) used.add(t.id);
    // Deezer ids where it gave them; a made-up id that another release already has is replaced
    let nextFree = -1;
    const uniqueIds = (tracks: Track[]) =>
      tracks.map(t => {
        if (!used.has(t.id)) {
          used.add(t.id);
          return t;
        }
        while (used.has(nextFree)) nextFree -= 1;
        used.add(nextFree);
        return { ...t, id: nextFree };
      });
    const patch = (id: string, tracks: Track[], cover: string) =>
      setDiscoverNode(prev =>
        prev && prev.id === discoverArtistId
          ? { ...prev, children: prev.children.map(c => (c.id === id ? { ...c, tracks, cover_url: c.cover_url || cover } : c)) }
          : prev
      );
    const missing: LibraryNode[] = [];
    for (const c of albums) {
      if (c.tracks?.length) continue;
      const hit = discoverTracklists.current.get(c.id);
      if (hit) patch(c.id, uniqueIds(hit.tracks), hit.cover);
      // The artist response already said the catalogue has none: no request needed to know it
      else if (discoverReleasesWithoutTracks.has(c.id)) markMissing(c.id);
      else if (!discoverMissing.has(c.id)) missing.push(c);
    }
    const total = albums.length;
    let done = total - missing.length;
    if (!missing.length) {
      setDiscoverFill(null);
      return;
    }
    setDiscoverFill({ id: discoverArtistId, done, total });
    let cancelled = false;
    const queue = [...missing];
    const worker = async () => {
      while (!cancelled) {
        const album = queue.shift();
        if (!album) return;
        try {
          const details = await fetchCatalogAlbumDetails(album.id.replace('discover:album:', ''));
          if (cancelled) return;
          const loaded = details ? discoverAlbumToNode(details) : null;
          if (loaded && loaded.tracks.length) {
            discoverTracklists.current.set(album.id, { tracks: loaded.tracks, cover: loaded.cover_url || '' });
            patch(album.id, uniqueIds(loaded.tracks), loaded.cover_url || '');
          } else markMissing(album.id);
        } catch (err) {
          console.warn('[discover artist tracks]', err);
          markMissing(album.id);
        }
        done += 1;
        if (!cancelled) setDiscoverFill(done >= total ? null : { id: discoverArtistId, done, total });
      }
    };
    void Promise.all([worker(), worker(), worker()]);
    return () => {
      cancelled = true;
    };
    // Runs once per artist page: the patches above change discoverNode, and must not start it again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discoverArtistId]);

  // A release shown as missing tracks gets them when its heal job is done: read it again from the catalogue
  useEffect(() => {
    if (!discoverArtistId || discoverMissing.size === 0) return;
    const byKey = new Map([...discoverMissing].map(id => [healKey(tracklistNeed(id)), id]));
    let live = true;
    const off = onHealed([...byKey.keys()], key => {
      const id = byKey.get(key);
      if (!id) return;
      // Kept Discover answers predate the heal: the next visit reads the catalogue again
      forgetDiscoverCache();
      void fetchCatalogAlbumDetails(id.replace('discover:album:', ''))
        .then(details => {
          const loaded = details ? discoverAlbumToNode(details) : null;
          if (!live || !loaded?.tracks.length) return;
          discoverTracklists.current.set(id, { tracks: loaded.tracks, cover: loaded.cover_url || '' });
          setDiscoverNode(prev => {
            if (!prev || prev.id !== discoverArtistId) return prev;
            const used = new Set<number>();
            for (const c of prev.children) for (const t of c.tracks || []) used.add(t.id);
            let next = -1;
            const tracks = loaded.tracks.map(t => {
              if (!used.has(t.id)) return (used.add(t.id), t);
              while (used.has(next)) next -= 1;
              used.add(next);
              return { ...t, id: next };
            });
            return { ...prev, children: prev.children.map(c => (c.id === id ? { ...c, tracks, cover_url: c.cover_url || loaded.cover_url || '' } : c)) };
          });
          setDiscoverMissing(prev => {
            const n = new Set(prev);
            n.delete(id);
            return n;
          });
        })
        .catch(() => {});
    });
    return () => {
      live = false;
      off();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discoverArtistId, discoverMissing]);

  /** Formats and the year span on this page, for the track list's Filter menu. */
  const activeTrackFacets = useMemo(() => collectFacets(activeFlatTracks), [activeFlatTracks]);

  const selectedNode = useMemo(() => {
    if (!selectedNodeId) return null;
    return findNodeById(tree, selectedNodeId);
  }, [tree, selectedNodeId]);

  // Check if album completion mode is active for a given container or any of its ancestors
  const isNodeCompletionEnabled = useCallback(
    (nodeId: string | null | undefined): boolean => {
      if (!nodeId) return false;
      if (completionFolderIds.has(nodeId)) return true;
      const path = findNodePath(tree, nodeId) || [];
      return path.some(p => completionFolderIds.has(p.id));
    },
    [completionFolderIds, tree]
  );

  const handleToggleFolderCompletion = async (folderId: string) => {
    const targetNode = findNodeById(tree, folderId);
    const folderName = targetNode?.name || 'Folder';
    const isCurrentlyEnabled = completionFolderIds.has(folderId);
    const nextSet = new Set(completionFolderIds);
    if (isCurrentlyEnabled) {
      nextSet.delete(folderId);
    } else {
      nextSet.add(folderId);
    }
    setCompletionFolderIds(nextSet);
    try {
      localStorage.setItem('fmsort_completion_folder_ids', JSON.stringify(Array.from(nextSet)));
      await saveSettings({ completionFolderIds: Array.from(nextSet) });
      showToast(
        isCurrentlyEnabled
          ? `Album completion mode disabled for "${folderName}"`
          : `Album completion mode enabled for "${folderName}"`
      );
    } catch {
      showToast('Saved completion mode state locally');
    }
  };

  // The dock uses the free width, and stops short of a library window dragged next to it
  const wsMaxWidth = useMemo(() => {
    const free = drawerArea.right - drawerArea.left - 2 * MARGIN;
    if (!isLibWindowOpen || libAt.side !== 'free') return free;
    const sameRow = dockAt.y < libAt.y + libAt.height && dockAt.y + dockSize.h > libAt.y;
    return sameRow && libAt.x > dockAt.x + 160 ? Math.min(free, libAt.x - dockAt.x - GAP) : free;
  }, [drawerArea.left, drawerArea.right, isLibWindowOpen, libAt.side, libAt.x, libAt.y, libAt.height, dockAt.x, dockAt.y, dockSize.h]);

  const firstSelectedTrack = useMemo(() => {
    if (selectedTrackIds.size === 0) return null;
    const firstId = Array.from(selectedTrackIds)[0];
    return activeFlatTracks.find(t => t.id === firstId) || null;
  }, [selectedTrackIds, activeFlatTracks]);

  const allLibraryTracks = useMemo(() => {
    const list: Track[] = [];
    for (const n of tree) {
      list.push(...flattenTracks(n));
    }
    return list;
  }, [tree]);

  const libraryArtistNames = useMemo(() => {
    const seen = new Set<string>();
    for (const tr of allLibraryTracks) {
      const artist = tr.a?.trim();
      if (artist && artist !== '—') seen.add(artist);
    }
    const walkArtists = (nodes: LibraryNode[]) => {
      for (const n of nodes) {
        if (n.type === 'Artist' && n.name.trim()) seen.add(n.name.trim());
        if (n.children?.length) walkArtists(n.children);
      }
    };
    walkArtists(tree);
    return Array.from(seen);
  }, [allLibraryTracks, tree]);

  const filteredRootNodes = useMemo(() => {
    if (!filterText) return tree;
    const q = parseSearchQuery(filterText);
    return tree.filter(n => hayMatches(searchHay(n.name, n.type), q));
  }, [tree, filterText]);

  const filteredMenuNodes = useMemo(() => {
    if (!menuSearch.trim()) return tree;
    const q = parseSearchQuery(menuSearch);
    const filterRec = (nodes: LibraryNode[]): LibraryNode[] => {
      const result: LibraryNode[] = [];
      for (const node of nodes) {
        const matchesSelf = hayMatches(searchHay(node.name, node.type), q);
        const filteredChildren = node.children ? filterRec(node.children) : [];
        if (matchesSelf || filteredChildren.length > 0) {
          result.push({
            ...node,
            children: filteredChildren.length > 0 ? filteredChildren : node.children,
          });
        }
      }
      return result;
    };
    return filterRec(tree);
  }, [tree, menuSearch]);

  // System items (Recently Played, …) rendered in a fixed strip above everything else
  // in the drawer, Discord-style. They are never part of categories or the pinned list.
  const systemNavNodes = useMemo(() => {
    const q = parseSearchQuery(menuSearch);
    return getSystemItems(tree).filter(n => hayMatches(searchHay(n.name), q));
  }, [tree, menuSearch]);

  // Only top-level crates can be pinned. A saved pin on something inside a crate is ignored
  // (e.g. a pinned crate that was later moved into another one).
  const pinnedCrateIds = useMemo(() => {
    const rootIds = new Set(tree.map(n => n.id));
    return savedPinIds.filter(id => rootIds.has(id) && !isSystemNode(id));
  }, [savedPinIds, tree]);

  // Navigation menu nodes in visual order: system items, user-pinned folders, then unpinned root folders.
  // (The legacy 'system' root folder is hidden entirely.)
  const displayedNavNodes = useMemo(() => {
    const baseNodes = menuSearch.trim() ? filteredMenuNodes : tree;

    const pinnedList: LibraryNode[] = [];
    pinnedCrateIds.forEach(id => {
      if (isSystemNode(id)) return;
      const found = findNodeById(baseNodes, id);
      if (found && !pinnedList.some(p => p.id === found.id)) {
        pinnedList.push(found);
      }
    });

    const pinnedSet = new Set(pinnedList.map(p => p.id));
    const unpinnedList = baseNodes.filter(n => !pinnedSet.has(n.id) && !isSystemNode(n.id));
    return [...systemNavNodes, ...pinnedList, ...unpinnedList];
  }, [tree, filteredMenuNodes, menuSearch, pinnedCrateIds, systemNavNodes]);

  // Separate pinned vs unpinned (non-system) nodes for categorized library drawer sections
  const { pinnedNavNodes, unpinnedNavNodes } = useMemo(() => {
    const pinned: LibraryNode[] = [];
    pinnedCrateIds.forEach(id => {
      if (isSystemNode(id)) return;
      const found = findNodeById(displayedNavNodes, id);
      if (found && !pinned.some(p => p.id === found.id)) pinned.push(found);
    });
    const pinnedSet = new Set(pinned.map(p => p.id));
    const unpinned = displayedNavNodes.filter(n => !pinnedSet.has(n.id) && !isSystemNode(n.id));
    return { pinnedNavNodes: pinned, unpinnedNavNodes: unpinned };
  }, [displayedNavNodes, pinnedCrateIds]);

  // All available categories derived from custom set + existing folders
  const allAvailableCategories = useMemo(() => {
    const set = new Set<string>(customCategories);
    const collect = (nodes: LibraryNode[]) => {
      for (const n of nodes) {
        if (n.category && n.category.trim() && !isSystemNode(n.id)) {
          set.add(n.category.trim());
        }
        if (n.children) collect(n.children);
      }
    };
    collect(tree);
    return Array.from(set);
  }, [customCategories, tree]);

  // Section folders into Categories for the library drawer. Folders without a category are
  // listed bare above the category sections (like Discord channels outside any category).
  const { categorySections, uncategorizedNavNodes } = useMemo(() => {
    const catMap = new Map<string, LibraryNode[]>();
    const uncategorized: LibraryNode[] = [];

    // Seed with user-created categories so empty categories still appear
    for (const cat of customCategories) {
      if (!catMap.has(cat)) catMap.set(cat, []);
    }

    for (const n of unpinnedNavNodes) {
      const cat = n.category?.trim();
      if (!cat) {
        uncategorized.push(n);
        continue;
      }
      if (!catMap.has(cat)) catMap.set(cat, []);
      catMap.get(cat)!.push(n);
    }

    const isSearching = Boolean(menuSearch.trim());
    const sections = Array.from(catMap.entries())
      .filter(([, nodes]) => !isSearching || nodes.length > 0)
      .sort(([a], [b]) => {
        // User-created categories keep their creation order; categories only found on nodes go after, A→Z
        const ia = customCategories.indexOf(a);
        const ib = customCategories.indexOf(b);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.localeCompare(b);
      })
      .map(([category, nodes]) => ({ category, nodes }));

    return { categorySections: sections, uncategorizedNavNodes: uncategorized };
  }, [unpinnedNavNodes, customCategories, menuSearch]);

  // The library window is as tall as its list, growing and shrinking with it
  useLayoutEffect(() => {
    const win = dropdownContainerRef.current;
    const list = win?.querySelector<HTMLElement>('.drawer-tree-list');
    const first = list?.firstElementChild as HTMLElement | null | undefined;
    const last = list?.lastElementChild as HTMLElement | null | undefined;
    if (!isLibWindowOpen || !win || !list || !first || !last) return;
    const listHeight = last.offsetTop + last.offsetHeight - first.offsetTop + 20;
    setContentLibHeight(Math.max(MIN_LIBRARY_HEIGHT, win.offsetHeight - list.clientHeight + listHeight));
  }, [isLibWindowOpen, openNodes, displayedNavNodes, categorySections, collapsedCategories]);

  // Library Drawer Keyboard Navigation State
  const [focusedLibNodeId, setFocusedLibNodeId] = useState<string | null>(null);
  /** The library tree is on screen: its own window, or the Index showing it. */
  const libraryShown = treeDropdownOpen || (!libraryDetached && indexMode !== 'collapsed' && libPanelView === 'library');

  // Clear keyboard focus when Library Drawer closes
  useEffect(() => {
    if (!libraryShown) {
      setFocusedLibNodeId(null);
    }
  }, [libraryShown]);

  // Keep focused tree item visible in scroll view and focused
  useEffect(() => {
    if (libraryShown && focusedLibNodeId) {
      const el = document.getElementById(`lib-tree-node-${focusedLibNodeId}`);
      if (el) {
        if (document.activeElement !== el && !el.contains(document.activeElement)) {
          el.focus({ preventScroll: true });
        }
        el.scrollIntoView({ block: 'nearest' });
      }
    }
  }, [focusedLibNodeId, libraryShown]);

  // Magic slug: "?sear=" URL query parameter opens the Music Search Modal with the specified query
  useEffect(() => {
    const checkSearSlug = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        if (params.has('sear')) {
          const queryText = params.get('sear') || '';
          const targetId = activeNodeIdRef.current || activeWorkspaceIdRef.current || 'uncategorized';
          setSearchInitialQuery(queryText);
          setSearchInitialTargetNodeId(targetId);
          setImportModalOpen(true);
        }
      } catch (err) {
        console.warn('Could not read ?sear= slug parameter:', err);
      }
    };

    checkSearSlug();
    window.addEventListener('popstate', checkSearSlug);
    return () => window.removeEventListener('popstate', checkSearSlug);
  }, []);

  const handleGoBack = () => {
    if (activePath.length > 1) {
      const parent = activePath[activePath.length - 2];
      if (!parent) return;
      // Came here from the parent: step back to it, so Forward still returns here (opening the parent
      // anew would add it to the history and leave Forward with nowhere to go)
      const ws = workspaces.find(w => w.id === activeWorkspaceIdRef.current);
      if (ws && ws.historyIndex > 0 && ws.history[ws.historyIndex - 1] === parent.id && stepActiveTabRef.current(-1)) return;
      selectNode(parent);
    } else {
      // Top level (or a Discover page): step back through this tab's history instead of jumping to the first crate.
      stepActiveTabRef.current(-1);
    }
  };

  const allContainers = useMemo(() => {
    const list: LibraryNode[] = [];
    const walk = (nodes: LibraryNode[]) => {
      for (const n of nodes) {
        list.push(n);
        if (n.children && n.children.length > 0) {
          walk(n.children);
        }
      }
    };
    walk(tree);
    return list;
  }, [tree]);

  const togglePinCrate = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (isSystemNode(id) || !tree.some(n => n.id === id)) return;
    setSavedPinIds(prev => {
      const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
      try {
        localStorage.setItem('fmsort_pinned_crates', JSON.stringify(next));
      } catch {}
      const node = findNodeById(tree, id);
      showToast(next.includes(id) ? `Pinned "${node?.name || 'folder'}" to submenu` : `Unpinned "${node?.name || 'folder'}"`);
      return next;
    });
  };

  const handleSetNodeCategory = async (node: LibraryNode, category: string | null) => {
    if (isSystemNode(node.id)) {
      showToast('System items cannot be assigned a category');
      return;
    }
    try {
      // Categories section root-level folders, so a nested folder is lifted to the root
      await updateNode(node.id, category ? { category, parent_id: null } : { category: null });
      if (category) rememberCategory(category);
      await loadTree(activeNodeIdRef.current || undefined);
      showToast(category ? `Moved "${node.name}" to category "${category}"` : `Cleared category for "${node.name}"`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to update folder category');
    }
  };

  const handleBatchSetNodeCategory = async (nodes: LibraryNode[], category: string | null) => {
    const eligible = nodes.filter(n => !isSystemNode(n.id));
    if (eligible.length === 0) return;
    try {
      for (const node of eligible) {
        await updateNode(node.id, category ? { category, parent_id: null } : { category: null });
      }
      if (category) rememberCategory(category);
      await loadTree(activeNodeIdRef.current || undefined);
      showToast(category ? `Assigned ${eligible.length} folders to "${category}"` : `Cleared category for ${eligible.length} folders`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to update folder categories');
    }
  };

  const persistCustomCategories = (next: string[]) => {
    try {
      localStorage.setItem('fmsort_custom_categories', JSON.stringify(next));
    } catch {}
  };

  // Make sure a category used on a folder is also in the user's category list (keeps its order stable)
  const rememberCategory = (name: string) => {
    setCustomCategories(prev => {
      if (prev.includes(name)) return prev;
      const next = [...prev, name];
      persistCustomCategories(next);
      return next;
    });
  };

  // Drop folders onto a category header (categoryName) or onto the uncategorized area (null)
  const handleDropOnCategory = async (e: React.DragEvent, categoryName: string | null) => {
    const nodesToUpdate = getDraggedNodeIds(e).filter(id => !isSystemNode(id));
    if (nodesToUpdate.length === 0) {
      clearDragState();
      return;
    }

    try {
      for (const id of nodesToUpdate) {
        // Categories section root-level folders: lift nested folders to the root when categorizing
        const node = findNodeById(tree, id);
        const updates: { category: string | null; parent_id?: null } = { category: categoryName };
        if (node?.parent_id) updates.parent_id = null;
        await updateNode(id, updates);
      }
      await loadTree(activeNodeIdRef.current || undefined);
      showToast(
        categoryName
          ? `Moved ${nodesToUpdate.length} folder(s) to "${categoryName}"`
          : `Removed category from ${nodesToUpdate.length} folder(s)`
      );
    } catch (err: any) {
      showToast(err?.message || 'Failed to update categories');
    } finally {
      clearDragState();
      setSelectedNodeIds(new Set());
    }
  };

  const handleAddCategoryPrompt = async () => {
    const clean = await promptDialog({
      title: 'New category',
      label: 'Category name',
      placeholder: 'e.g. Electronic, Favorites, To sort...',
      confirmLabel: 'Create category',
      validate: (name) =>
        allAvailableCategories.includes(name) ? `"${name}" already exists` : null,
    });
    if (!clean) return;
    rememberCategory(clean);
    showToast(`Created category "${clean}"`);
  };

  // Collect every node (any depth) assigned to a category
  const collectNodesInCategory = (category: string): LibraryNode[] => {
    const out: LibraryNode[] = [];
    const walk = (nodes: LibraryNode[]) => {
      for (const n of nodes) {
        if (n.category?.trim() === category) out.push(n);
        if (n.children) walk(n.children);
      }
    };
    walk(tree);
    return out;
  };

  const handleRenameCategory = async (oldName: string, rawNewName: string) => {
    const newName = rawNewName.trim();
    setRenamingCategory(null);
    if (!newName || newName === oldName) return;
    if (allAvailableCategories.includes(newName)) {
      showToast(`Category "${newName}" already exists`);
      return;
    }
    try {
      for (const n of collectNodesInCategory(oldName)) {
        await updateNode(n.id, { category: newName });
      }
      setCustomCategories(prev => {
        const next = prev.includes(oldName) ? prev.map(c => (c === oldName ? newName : c)) : [...prev, newName];
        persistCustomCategories(next);
        return next;
      });
      setCollapsedCategories(prev => {
        if (!(oldName in prev)) return prev;
        const { [oldName]: wasCollapsed, ...rest } = prev;
        const next = { ...rest, [newName]: Boolean(wasCollapsed) };
        try { localStorage.setItem('fmsort_collapsed_categories', JSON.stringify(next)); } catch {}
        return next;
      });
      await loadTree(activeNodeIdRef.current || undefined);
      showToast(`Renamed category "${oldName}" to "${newName}"`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to rename category');
    }
  };

  // Deleting a category only removes the grouping: its folders become uncategorized, nothing is deleted
  const handleDeleteCategory = async (category: string) => {
    const members = collectNodesInCategory(category);
    const confirmed = await confirmDialog({
      title: `Delete category "${category}"?`,
      message:
        members.length > 0
          ? `Its ${members.length} folder(s) will be kept and become uncategorized.`
          : 'This category is empty.',
      confirmLabel: 'Delete category',
      danger: true,
    });
    if (!confirmed) return;
    try {
      for (const n of members) {
        await updateNode(n.id, { category: null });
      }
      setCustomCategories(prev => {
        const next = prev.filter(c => c !== category);
        persistCustomCategories(next);
        return next;
      });
      await loadTree(activeNodeIdRef.current || undefined);
      showToast(`Deleted category "${category}"`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to delete category');
    }
  };

  const moveCrateOrder = async (nodeId: string, direction: 'up' | 'down', e: React.MouseEvent) => {
    e.stopPropagation();
    const node = findNodeById(tree, nodeId);
    if (!node) return;
    const parent = node.parent_id ? findNodeById(tree, node.parent_id) : null;
    const siblings = parent ? (parent.children || []) : tree;
    const idx = siblings.findIndex(s => s.id === nodeId);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= siblings.length) return;

    const other = siblings[targetIdx];
    try {
      await Promise.all([
        updateNode(node.id, { sort_order: targetIdx }),
        updateNode(other.id, { sort_order: idx }),
      ]);
      await loadTree(activeNodeId);
      showToast(`Moved "${node.name}" ${direction}`);
    } catch {
      showToast('Failed to reorder folder');
    }
  };

  const movePinnedOrder = (idx: number, targetIdx: number) => {
    if (targetIdx < 0 || targetIdx >= savedPinIds.length) return;
    setSavedPinIds(prev => {
      const copy = [...prev];
      const [removed] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, removed);
      try {
        localStorage.setItem('fmsort_pinned_crates', JSON.stringify(copy));
      } catch {}
      return copy;
    });
  };

  // ---- Workspace tabs: every page (library, Discover, profiles, Media) can live in a tab, as in a browser ----
  const currentPageId = livePage
    ? livePageId(livePage)
    : publicProfileSlug
    ? profilePageId(publicProfileSlug)
    : isMediaMode
      ? MEDIA_PAGE_ID
      : isProfileMode
        ? LOCAL_PROFILE_NODE_ID
        : activeNodeId;
  // Set once the library has loaded and the start-up tab is settled; before that the loader owns the tabs
  const tabsReadyRef = useRef(false);
  // A tab whose page is still loading (a Discover page after a reload): keep the page it was on until it arrives
  const tabRestorePendingRef = useRef<string | null>(null);

  // The active tab follows whatever page is on screen
  useEffect(() => {
    if (!tabsReadyRef.current || !currentPageId) return;
    const wsId = activeWorkspaceIdRef.current;
    if (tabRestorePendingRef.current === wsId) return;
    const discoverPage = isDiscoverPageId(currentPageId)
      ? discoverPagesRef.current.get(currentPageId) || (discoverNode?.id === currentPageId ? discoverNode : null)
      : null;
    setWorkspaces(prev => {
      const ws = prev.find(w => w.id === wsId);
      if (!ws) return prev;
      const samePage = ws.nodeId === currentPageId;
      const label = discoverPage ? discoverPage.name : samePage ? ws.label : undefined;
      const cover = discoverPage ? discoverPage.cover_url || null : samePage ? ws.cover : undefined;
      if (samePage && ws.label === label && ws.cover === cover) return prev;
      const history = samePage ? ws.history : [...ws.history.slice(0, ws.historyIndex + 1), currentPageId];
      return prev.map(w =>
        w.id === wsId
          ? { ...w, nodeId: currentPageId, label, cover, history, historyIndex: samePage ? w.historyIndex : history.length - 1 }
          : w
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPageId, activeWorkspaceId, discoverNode]);

  // After switching libraries (signing in or out), show the new active tab's page once its library is in
  useEffect(() => {
    const wsId = pendingTabShowRef.current;
    if (!wsId || loading || !tabsReadyRef.current) return;
    pendingTabShowRef.current = null;
    const ws = workspaces.find(w => w.id === wsId);
    if (ws && ws.id === activeWorkspaceIdRef.current && ws.nodeId) showTabPage(ws);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, loading]);

  // Profile tabs load ahead of time, so switching to one never shows "Loading…"
  useEffect(() => {
    for (const ws of workspaces) {
      const slug = profileSlugFromPageId(ws.nodeId);
      if (slug && slug !== ownProfileSlug && ws.id !== activeWorkspaceId) prefetchPublicProfile(slug);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaces]);

  /** Reopens a Discover page after a reload, when only its id was saved with the tab. */
  const restoreDiscoverTab = async (ws: Workspace) => {
    const id = ws.nodeId;
    let node: LibraryNode | null = null;
    tabRestorePendingRef.current = ws.id;
    try {
      if (id.startsWith('discover:album:')) {
        const details = await fetchDiscoverAlbumDetails(id.slice('discover:album:'.length));
        if (details) node = discoverAlbumToNode(details);
      } else if (id.startsWith('discover:artist:')) {
        const details = await fetchDiscoverArtistDetails(id.slice('discover:artist:'.length));
        if (details) node = discoverArtistToNode(details);
      }
    } catch {
      node = null;
    }
    if (tabRestorePendingRef.current !== ws.id) return; // the person moved on
    tabRestorePendingRef.current = null;
    if (activeWorkspaceIdRef.current !== ws.id) return;
    if (!node) {
      showToast(`Couldn't reopen "${ws.label || 'this page'}"`);
      const root = tree[0];
      if (root) selectNode(root, false, { exitProfileMode: true });
      return;
    }
    discoverPagesRef.current.set(node.id, node);
    setDiscoverNode(node);
    selectNode(node, false, { exitProfileMode: true });
  };

  /** Puts a tab's page on screen, without adding a browser history entry. */
  const showTabPage = (ws: Workspace) => {
    const pageId = ws.nodeId;
    const depth = navDepthRef.current;
    if (pageId === MEDIA_PAGE_ID) {
      navigateToMedia(false);
      window.history.replaceState({ inMedia: true, workspaceId: ws.id, depth }, '', getAppRootPathname());
      return;
    }
    const live = liveTargetFromPageId(pageId);
    if (live) {
      navigateToLive(live, false);
      window.history.replaceState({ livePage: live, workspaceId: ws.id, depth }, '', live === 'home' ? '/live' : livePath(live));
      return;
    }
    const slug = profileSlugFromPageId(pageId);
    if ((slug && slug === ownProfileSlug) || (isProfileNode(pageId) && !profileHiddenRef.current)) {
      navigateToProfile(false);
      window.history.replaceState({ nodeId: LOCAL_PROFILE_NODE_ID, inProfile: true, workspaceId: ws.id, depth }, '', getProfilePathname());
      return;
    }
    if (slug) {
      isMediaModeRef.current = false;
      setIsMediaMode(false);
      isProfileModeRef.current = false;
      setIsProfileMode(false);
      setPublicProfileSlug(slug);
      window.history.replaceState({ publicProfile: slug, workspaceId: ws.id, depth }, '', `/${slug}`);
      return;
    }
    if (isDiscoverPageId(pageId)) {
      const page = discoverPagesRef.current.get(pageId) || (discoverNode?.id === pageId ? discoverNode : null);
      if (page) {
        setDiscoverNode(page);
        selectNode(page, false, { exitProfileMode: true });
        window.history.replaceState({ nodeId: page.id, workspaceId: ws.id, depth }, '', getAppRootPathname());
      } else {
        void restoreDiscoverTab(ws);
      }
      return;
    }
    setPublicProfileSlug('');
    isMediaModeRef.current = false;
    setIsMediaMode(false);
    isProfileModeRef.current = false;
    setIsProfileMode(false);
    const target = pageId && findNodeById(tree, pageId) ? pageId : tree[0]?.id || pageId;
    activeNodeIdRef.current = target;
    setActiveNodeId(target);
    window.history.replaceState({ nodeId: target, workspaceId: ws.id, depth }, '', getAppRootPathname());
  };

  /**
   * Moves a tab back (delta < 0) or forward through its own history and shows that page.
   * Returns false when the tab has nowhere to go that way.
   */
  const stepTabHistoryIn = (tabs: Workspace[], ws: Workspace, delta: number): boolean => {
    if (!delta || ws.history.length === 0) return false;
    const idx = Math.max(0, Math.min(ws.history.length - 1, ws.historyIndex + delta));
    const pageId = ws.history[idx];
    if (idx === ws.historyIndex || !pageId) return false;
    const next: Workspace = { ...ws, nodeId: pageId, historyIndex: idx, label: undefined, cover: undefined };
    if (!tabs.some(w => w.id === ws.id)) return false;
    setWorkspaces(prev => prev.map(w => (w.id === ws.id ? next : w)));
    setSelectedTrackIds(new Set());
    setSelectedNodeIds(new Set());
    showTabPage(next);
    return true;
  };
  /** In-app Back/Forward (Backspace, [ ], Alt+←/→): the tab you are on only. */
  const stepActiveTab = (delta: number): boolean => {
    const ws = workspaces.find(w => w.id === activeWorkspaceIdRef.current);
    if (!ws) return false;
    // Leaving a page with unsaved profile edits asks first, as clicking away does
    const idx = Math.max(0, Math.min(ws.history.length - 1, ws.historyIndex + delta));
    if (delta && idx !== ws.historyIndex && ws.history[idx] && hasUnsavedChanges()) {
      guardUnsaved(() => stepActiveTabRef.current(delta));
      return true;
    }
    return stepTabHistoryIn(workspaces, ws, delta);
  };
  const stepActiveTabRef = useRef(stepActiveTab);
  stepActiveTabRef.current = stepActiveTab;

  // Switching tabs swaps the page in place, as a browser does: no enter animation, and each tab keeps
  // its own scroll position.
  const tabScrollRef = useRef(new Map<string, { pageId: string; top: number }>());
  const pendingTabScrollRef = useRef<string | null>(null);
  const tabSwitchTimerRef = useRef<number | undefined>(undefined);
  const markTabSwitch = () => {
    const main = mainScrollRef.current;
    if (!main) return;
    main.dataset.tabSwitch = 'true';
    window.clearTimeout(tabSwitchTimerRef.current);
    tabSwitchTimerRef.current = window.setTimeout(() => {
      delete main.dataset.tabSwitch;
    }, 700);
  };
  useLayoutEffect(() => {
    const wsId = pendingTabScrollRef.current;
    const el = mainScrollRef.current;
    if (!wsId || wsId !== activeWorkspaceId || !el) return;
    pendingTabScrollRef.current = null;
    const saved = tabScrollRef.current.get(wsId);
    el.scrollTop = saved && saved.pageId === currentPageId ? saved.top : 0;
    setIsScrolled(el.scrollTop > 15);
  }, [activeWorkspaceId, currentPageId]);

  const activateTab = (ws: Workspace, isDragging = false) => {
    const fromId = activeWorkspaceIdRef.current;
    if (ws.id !== fromId && hasUnsavedChanges()) {
      guardUnsaved(() => activateTab(ws, isDragging));
      return;
    }
    if (ws.id !== fromId) {
      const main = mainScrollRef.current;
      if (main && fromId) tabScrollRef.current.set(fromId, { pageId: currentPageId, top: main.scrollTop });
      pendingTabScrollRef.current = ws.id;
      markTabSwitch();
    }
    tabRestorePendingRef.current = null;
    activeWorkspaceIdRef.current = ws.id;
    setActiveWorkspaceId(ws.id);
    if (!isDragging) {
      setSelectedTrackIds(new Set());
      setSelectedNodeIds(new Set());
    }
    showTabPage(ws);
  };

  const switchWorkspace = (wsId: string, isDragging = false) => {
    const ws = workspaces.find(w => w.id === wsId);
    if (ws) activateTab(ws, isDragging);
  };

  // Start-up: once the library is in, settle which tab is on screen
  useEffect(() => {
    if (loading || tabsReadyRef.current) return;
    tabsReadyRef.current = true;
    const active = workspaces.find(w => w.id === activeWorkspaceIdRef.current) || workspaces[0];
    if (!active) return;
    if (active.id !== activeWorkspaceIdRef.current) {
      activeWorkspaceIdRef.current = active.id;
      setActiveWorkspaceId(active.id);
    }
    if (currentPageId && isAppPageId(currentPageId) && active.nodeId && active.nodeId !== currentPageId) {
      // The address opened a page (someone's profile): show it in its own tab, as a browser would
      const existing = workspaces.find(w => w.nodeId === currentPageId);
      const tab = existing || makeWorkspace(currentPageId);
      if (!existing) setWorkspaces(prev => insertTabAfter(prev, active.id, tab));
      activeWorkspaceIdRef.current = tab.id;
      setActiveWorkspaceId(tab.id);
      // This history entry belongs to the new tab: Back/Forward onto it must not move the first tab
      window.history.replaceState({ ...(window.history.state || {}), workspaceId: tab.id }, '', window.location.href);
      return;
    }
    // Media and Discover tabs have no address of their own: reopen them when the app opens on the root
    if (isNonLibraryPageId(active.nodeId) && active.nodeId !== currentPageId && !isAppPageId(currentPageId)) {
      showTabPage(active);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  const pageIdForNode = (node: LibraryNode) => (isProfileNode(node.id) ? LOCAL_PROFILE_NODE_ID : node.id);

  /**
   * Opens a page in a new tab. A page that already has a tab is switched to instead.
   * Background tabs (⌘-click, middle-click, ⌘↵) open without leaving the page you are on.
   */
  const openPageInNewTab = (
    pageId: string,
    opts: { switchTo?: boolean; label?: string; cover?: string | null; atEnd?: boolean } = {}
  ) => {
    if (!pageId) return;
    const switchTo = opts.switchTo ?? true;
    const name = opts.label || describeTab({ id: '', nodeId: pageId, history: [], historyIndex: 0, label: opts.label }).title;
    if (appSettingsRef.current.disableWorkspaces) {
      openPageInCurrentTab(pageId);
      return;
    }
    const existing = workspaces.find(ws => ws.nodeId === pageId);
    if (existing) {
      if (switchTo) activateTab(existing);
      else showToast(`"${name}" is already open in a tab`);
      return;
    }
    const tab = makeWorkspace(pageId, { label: opts.label, cover: opts.cover });
    setWorkspaces(prev => (opts.atEnd ? normalizeTabOrder([...prev, tab]) : insertTabAfter(prev, activeWorkspaceIdRef.current, tab)));
    if (switchTo) activateTab(tab);
    else showToast(`Opened "${name}" in a new tab`);
  };

  /** Shows a page in the tab you are on, adding a browser history entry. */
  const openPageInCurrentTab = (pageId: string) => {
    if (pageId === MEDIA_PAGE_ID) {
      navigateToMedia();
      return;
    }
    if (liveTargetFromPageId(pageId)) {
      navigateToLive(liveTargetFromPageId(pageId));
      return;
    }
    if (isProfileNode(pageId)) {
      navigateToProfile();
      return;
    }
    const slug = profileSlugFromPageId(pageId);
    if (slug) {
      openProfileRef.current(slug);
      return;
    }
    const node = findNodeById(tree, pageId) || discoverPagesRef.current.get(pageId) || null;
    if (node) {
      if (isDiscoverPageId(node.id)) setDiscoverNode(node);
      selectNode(node, true, { exitProfileMode: true });
    }
  };

  const openInNewWorkspace = (node: LibraryNode, switchTo: boolean = true) => {
    if (isDiscoverPageId(node.id)) discoverPagesRef.current.set(node.id, node);
    const pageId = pageIdForNode(node);
    openPageInNewTab(pageId, {
      switchTo,
      label: isNonLibraryPageId(pageId) ? node.name : undefined,
      cover: isNonLibraryPageId(pageId) ? node.cover_url || null : undefined,
    });
  };

  const openProfileInNewTab = (username: string, switchTo = true) => {
    const slug = String(username || '').toLowerCase();
    if (!slug) return;
    // Warm it now, so the tab shows the profile as soon as it is opened
    if (slug !== ownProfileSlug) prefetchPublicProfile(slug);
    openPageInNewTab(slug === ownProfileSlug ? LOCAL_PROFILE_NODE_ID : profilePageId(slug), { switchTo, label: `@${slug}` });
  };
  const openProfileInNewTabRef = useRef(openProfileInNewTab);
  openProfileInNewTabRef.current = openProfileInNewTab;

  /** Closes tabs, keeping them in Recently closed. The last tab is never closed: it goes back to the library root. */
  const closeTabs = (ids: string[]) => {
    const closing = workspaces.filter(w => ids.includes(w.id));
    if (closing.length === 0) return;
    // Closing the tab that holds unsaved profile edits asks first
    if (ids.includes(activeWorkspaceIdRef.current) && hasUnsavedChanges()) {
      guardUnsaved(() => closeTabsRef.current(ids));
      return;
    }
    const remaining = workspaces.filter(w => !ids.includes(w.id));
    if (remaining.length === 0) {
      const root = tree[0];
      const only = closing[0];
      if (!root || (closing.length === 1 && only && only.nodeId === root.id)) return;
      setClosedTabs(prev => pushClosedTabs(prev, closing));
      const fresh = makeWorkspace(root.id);
      setWorkspaces([fresh]);
      activateTab(fresh);
      return;
    }
    setClosedTabs(prev => pushClosedTabs(prev, closing));
    const activeId = activeWorkspaceIdRef.current;
    const next = ids.includes(activeId) ? nextActiveAfterClosing(workspaces, activeId, ids) : null;
    setWorkspaces(remaining);
    if (next) activateTab(next);
  };
  const closeTabsRef = useRef(closeTabs);
  closeTabsRef.current = closeTabs;

  const reopenClosedTab = (index = 0) => {
    const tab = closedTabs[index];
    if (!tab) {
      showToast('No recently closed tabs');
      return;
    }
    setClosedTabs(prev => prev.filter((_, i) => i !== index));
    // Always a fresh id: the closed tab's old one may be back in use (reopening twice, or another tab)
    const revived: Workspace = { ...tab, id: newWorkspaceId() };
    setWorkspaces(prev => normalizeTabOrder([...prev, revived]));
    activateTab(revived);
  };

  const duplicateTab = (wsId: string) => {
    const ws = workspaces.find(w => w.id === wsId);
    if (!ws) return;
    const copy = makeWorkspace(ws.nodeId, { label: ws.label, cover: ws.cover, history: [...ws.history], historyIndex: ws.historyIndex });
    setWorkspaces(prev => insertTabAfter(prev, ws.id, copy));
    activateTab(copy);
  };

  const toggleTabPinned = (wsId: string) => {
    setWorkspaces(prev => {
      const ws = prev.find(w => w.id === wsId);
      return ws ? setTabPinned(prev, wsId, !ws.pinned) : prev;
    });
  };

  const moveTabBy = (wsId: string, delta: number) => {
    setWorkspaces(prev => {
      const idx = prev.findIndex(w => w.id === wsId);
      if (idx === -1) return prev;
      return moveTab(prev, wsId, delta > 0 ? idx + 1 + delta : idx + delta);
    });
  };

  /** Title, artwork and kind of a tab's page, for the tab strip, its menu and the new-tab picker. */
  const describeTab = (ws: Workspace) => {
    const pageId = ws.nodeId;
    if (pageId === MEDIA_PAGE_ID) {
      return { title: 'Media', kind: 'Page', cover: null as string | null, coverType: 'folder' as const, round: false, url: '' };
    }
    const live = liveTargetFromPageId(pageId);
    if (live) {
      const show = live !== 'home';
      return { title: show ? liveTabMeta[live]?.label || 'Show' : 'Live', kind: show ? 'Live · Show' : 'Page', cover: (show && liveTabMeta[live]?.cover) || null, coverType: 'artist' as const, round: false, url: show ? livePath(live) : '/live' };
    }
    const slug = profileSlugFromPageId(pageId);
    if (isProfileNode(pageId) || (slug && slug === ownProfileSlug)) {
      return {
        title: authUser?.displayName || 'Your profile',
        kind: 'Your profile',
        cover: authUser?.avatarUrl || null,
        coverType: 'artist' as const,
        round: true,
        url: authUser?.username ? `/${authUser.username}` : '',
      };
    }
    if (slug) {
      const seen = profileTabMeta[slug];
      return { title: seen?.label || ws.label || `@${slug}`, kind: `Profile · @${slug}`, cover: seen?.cover || ws.cover || null, coverType: 'artist' as const, round: true, url: `/${slug}` };
    }
    const node =
      (pageId ? findNodeById(tree, pageId) : tree[0]) ||
      (isDiscoverPageId(pageId) ? discoverPagesRef.current.get(pageId) || (discoverNode?.id === pageId ? discoverNode : null) : null);
    const isDiscover = isDiscoverPageId(pageId);
    const type = node?.type || (pageId.startsWith('discover:artist:') ? 'Artist' : 'Album');
    const trackCount = node?.tracks?.length || 0;
    return {
      title: node?.name || ws.label || (isDiscover ? 'Discover' : ws.nodeId ? 'Missing page' : 'Library'),
      kind: `${isDiscover ? 'Discover · ' : ''}${type}${trackCount ? ` · ${trackCount} track${trackCount === 1 ? '' : 's'}` : ''}`,
      cover: node?.cover_url || ws.cover || null,
      coverType: (type === 'Artist' ? 'artist' : type === 'Playlist' ? 'playlist' : type === 'Folder' ? 'folder' : 'album') as
        | 'artist'
        | 'playlist'
        | 'folder'
        | 'album',
      round: type === 'Artist',
      url: '',
    };
  };

  /** A tab's icon: its artwork, or the page's own symbol. */
  const renderTabIcon = (ws: Workspace, size = 14) => {
    if (ws.nodeId === MEDIA_PAGE_ID) return <Newspaper size={size - 1} strokeWidth={2.2} style={{ color: '#f3a87b' }} />;
    if (liveTargetFromPageId(ws.nodeId) && !liveTabMeta[liveTargetFromPageId(ws.nodeId)]?.cover) return <Ticket size={size - 1} strokeWidth={2.2} style={{ color: '#f3a87b' }} />;
    const d = describeTab(ws);
    return (
      <CoverArt
        id={ws.nodeId || undefined}
        src={d.cover}
        alt={d.title}
        size={size}
        type={d.coverType}
        seed={d.title}
        rounded={d.round ? 'full' : 2}
      />
    );
  };

  const tabMenuFor = (wsId: string | null): { header?: TabMenuHeader; entries: TabMenuEntry[] } => {
    const ws = wsId ? workspaces.find(w => w.id === wsId) : undefined;
    const openPicker = () => {
      setRateMenuOpen(false);
      setWorkspacePickerSearch('');
      setWorkspacePickerOpen(true);
    };
    const general: TabMenuEntry[] = [
      { kind: 'item', id: 'new', label: 'New tab', icon: <Plus size={13} />, shortcut: `${ALT}T`, onSelect: openPicker },
      {
        kind: 'item',
        id: 'reopen',
        label: closedTabs[0] ? `Reopen "${describeTab(closedTabs[0]).title}"` : 'Reopen closed tab',
        icon: <HistoryIcon size={13} />,
        shortcut: `${ALT}⇧T`,
        disabled: closedTabs.length === 0,
        onSelect: () => reopenClosedTab(),
      },
    ];
    if (!ws) {
      return {
        entries: [
          ...general,
          { kind: 'divider', id: 'd1' },
          {
            kind: 'item',
            id: 'close-all',
            label: 'Close all tabs',
            icon: <CircleX size={13} />,
            danger: true,
            disabled: workspaces.length <= 1 && workspaces[0]?.nodeId === tree[0]?.id,
            onSelect: () => closeTabs(workspaces.map(w => w.id)),
          },
        ],
      };
    }
    const d = describeTab(ws);
    const idx = workspaces.findIndex(w => w.id === ws.id);
    const pinnedCount = workspaces.filter(w => w.pinned).length;
    const groupStart = ws.pinned ? 0 : pinnedCount;
    const groupEnd = ws.pinned ? pinnedCount - 1 : workspaces.length - 1;
    const libNode = !isNonLibraryPageId(ws.nodeId) ? findNodeById(tree, ws.nodeId) : null;
    const others = workspaces.filter(w => w.id !== ws.id && !w.pinned);
    const toRight = workspaces.slice(idx + 1).filter(w => !w.pinned);
    const absoluteUrl = d.url ? `${window.location.origin}${d.url}` : '';
    const entries: TabMenuEntry[] = [
      ...general,
      { kind: 'divider', id: 'd0' },
      {
        kind: 'item',
        id: 'duplicate',
        label: 'Duplicate tab',
        icon: <CopyPlus size={13} />,
        onSelect: () => duplicateTab(ws.id),
      },
      {
        kind: 'item',
        id: 'pin',
        label: ws.pinned ? 'Unpin tab' : 'Pin tab',
        icon: ws.pinned ? <PinOff size={13} /> : <Pin size={13} />,
        onSelect: () => toggleTabPinned(ws.id),
      },
      {
        kind: 'item',
        id: 'move-left',
        label: 'Move tab left',
        icon: <ArrowLeftToLine size={13} />,
        disabled: idx <= groupStart,
        onSelect: () => moveTabBy(ws.id, -1),
      },
      {
        kind: 'item',
        id: 'move-right',
        label: 'Move tab right',
        icon: <ArrowRightToLine size={13} />,
        disabled: idx >= groupEnd,
        onSelect: () => moveTabBy(ws.id, 1),
      },
    ];
    if (libNode || absoluteUrl) entries.push({ kind: 'divider', id: 'd-page' });
    if (libNode) {
      entries.push({
        kind: 'item',
        id: 'reveal',
        label: 'Show in library',
        icon: <Library size={13} />,
        onSelect: () => {
          const path = findNodePath(tree, libNode.id) || [];
          setOpenNodes(prev => {
            const next = { ...prev };
            for (const p of path.slice(0, -1)) next[p.id] = true;
            return next;
          });
          showLibrary('open');
          setFocusedLibNodeId(libNode.id);
          window.setTimeout(() => document.getElementById(`lib-tree-node-${libNode.id}`)?.scrollIntoView({ block: 'center' }), 80);
        },
      });
    }
    if (absoluteUrl) {
      entries.push(
        {
          kind: 'item',
          id: 'browser-tab',
          label: 'Open in browser tab',
          icon: <ExternalLink size={13} />,
          onSelect: () => window.open(absoluteUrl, '_blank', 'noopener'),
        },
        {
          kind: 'item',
          id: 'copy-link',
          label: 'Copy link',
          icon: <Link2 size={13} />,
          onSelect: () => {
            void navigator.clipboard?.writeText(absoluteUrl).then(
              () => showToast('Link copied'),
              () => showToast(absoluteUrl)
            );
          },
        }
      );
    }
    entries.push(
      { kind: 'divider', id: 'd-close' },
      {
        kind: 'item',
        id: 'close',
        label: 'Close tab',
        icon: <X size={13} />,
        shortcut: `${ALT}W`,
        onSelect: () => closeTabs([ws.id]),
      },
      {
        kind: 'item',
        id: 'close-others',
        label: 'Close other tabs',
        icon: <CircleX size={13} />,
        disabled: others.length === 0,
        onSelect: () => closeTabs(others.map(w => w.id)),
      },
      {
        kind: 'item',
        id: 'close-right',
        label: 'Close tabs to the right',
        icon: <ArrowRightToLine size={13} />,
        disabled: toRight.length === 0,
        onSelect: () => closeTabs(toRight.map(w => w.id)),
      }
    );
    return {
      header: { title: d.title, subtitle: `${ws.pinned ? 'Pinned · ' : ''}${d.kind}`, icon: renderTabIcon(ws, 28) },
      entries,
    };
  };

  const findArtistInLibrary = (nodes: LibraryNode[], artistName: string): LibraryNode | null => {
    if (!artistName || !artistName.trim()) return null;
    const cleanTarget = artistName.trim().toLowerCase();

    let firstArtistMatch: LibraryNode | null = null;
    let firstFolderMatch: LibraryNode | null = null;

    const traverse = (items: LibraryNode[]): boolean => {
      for (const item of items) {
        if (isRecentlyPlayedNodeId(item.id) || item.id.startsWith('discover:')) {
          continue;
        }
        const itemName = item.name.trim().toLowerCase();
        if (itemName === cleanTarget) {
          if (item.type === 'Artist') {
            firstArtistMatch = item;
            return true;
          } else if (!firstFolderMatch) {
            firstFolderMatch = item;
          }
        }
        if (item.children && item.children.length > 0) {
          if (traverse(item.children)) return true;
        }
      }
      return false;
    };

    traverse(nodes);
    return firstArtistMatch || firstFolderMatch;
  };

  const findAlbumInLibrary = (nodes: LibraryNode[], albumName: string, artistName?: string): LibraryNode | null => {
    if (!albumName || !albumName.trim()) return null;
    const cleanAlbum = albumName.trim().toLowerCase();
    const cleanArtist = artistName ? artistName.trim().toLowerCase() : '';

    let exactMatch: LibraryNode | null = null;
    let titleOnlyMatch: LibraryNode | null = null;

    const traverse = (items: LibraryNode[], parentName = ''): boolean => {
      for (const item of items) {
        if (isRecentlyPlayedNodeId(item.id) || item.id.startsWith('discover:')) {
          continue;
        }
        const itemName = item.name.trim().toLowerCase();
        if (itemName === cleanAlbum) {
          const parentMatchesArtist = cleanArtist && parentName && parentName.toLowerCase() === cleanArtist;
          const tracksMatchArtist = cleanArtist && Boolean(item.tracks?.some(t => t.a && t.a.trim().toLowerCase() === cleanArtist));

          if (parentMatchesArtist || tracksMatchArtist) {
            exactMatch = item;
            return true;
          }
          if (!titleOnlyMatch) {
            titleOnlyMatch = item;
          }
        }
        if (item.children && item.children.length > 0) {
          if (traverse(item.children, item.name)) return true;
        }
      }
      return false;
    };

    traverse(nodes);
    return exactMatch || titleOnlyMatch;
  };

  const handleNavigateToArtist = async (artistName: string) => {
    if (!artistName || !artistName.trim()) return;
    const cleanName = artistName.trim();

    // 1. Check user's library first (earliest / first created)
    const libArtist = findArtistInLibrary(tree, cleanName);
    if (libArtist) {
      const existingWs = workspaces.find(ws => ws.nodeId === libArtist.id);
      if (existingWs) {
        switchWorkspace(existingWs.id);
      } else {
        selectNode(libArtist);
      }
      showToast(`Opened "${libArtist.name}" in Library`);
      return;
    }

    // 2. Discover mode fallback
    await openArtistInDiscover(cleanName);
  };

  /** Opens the artist's Discover page, matched by name (exact match first), even when the artist is in the library. */
  const openArtistInDiscover = async (artistName: string) => {
    const cleanName = artistName.trim();
    if (!cleanName) return;
    showToast(`Looking up "${cleanName}" in Discover...`);
    try {
      // The exact name opens in one round trip (the server finds artists by name too); otherwise the
      // closest search result, as before
      const direct = await fetchDiscoverArtistDetails(cleanName).catch(() => null);
      let details = direct && direct.name.toLowerCase() === cleanName.toLowerCase() ? direct : null;
      if (!details) {
        const results = await searchDiscover(cleanName);
        const matchedArtist =
          results.artists.find(a => a.name.toLowerCase() === cleanName.toLowerCase()) ||
          results.artists[0];

        if (!matchedArtist) {
          await alertDialog({ title: 'Not found in Discover', message: `No Discover page was found for "${cleanName}".` });
          return;
        }

        details = await fetchDiscoverArtistDetails(matchedArtist.id);
      }
      if (!details) {
        await alertDialog({ title: 'Discover page unavailable', message: `The Discover page for "${cleanName}" could not be loaded. Try again.` });
        return;
      }
      const node = discoverArtistToNode(details);
      setDiscoverNode(node);
      selectNode(node);
      showToast(`Opened "${details.name}" in Discover`);
    } catch (err) {
      console.warn('openArtistInDiscover error:', err);
      await alertDialog({ title: 'Discover page unavailable', message: `The Discover page for "${cleanName}" could not be loaded. Try again.` });
    }
  };

  const handleNavigateToAlbum = async (albumName: string, artistName?: string) => {
    if (!albumName || !albumName.trim()) return;
    const cleanAlbum = albumName.trim();
    const cleanArtist = artistName ? artistName.trim() : '';

    // 1. Check user's library first (earliest / first created)
    const libAlbum = findAlbumInLibrary(tree, cleanAlbum, cleanArtist);
    if (libAlbum) {
      const existingWs = workspaces.find(ws => ws.nodeId === libAlbum.id);
      if (existingWs) {
        switchWorkspace(existingWs.id);
      } else {
        selectNode(libAlbum);
      }
      showToast(`Opened "${libAlbum.name}" in Library`);
      return;
    }

    // 2. Discover mode fallback
    const query = cleanArtist ? `${cleanArtist} ${cleanAlbum}` : cleanAlbum;
    showToast(`Looking up "${cleanAlbum}" in Discover...`);
    try {
      const results = await searchDiscover(query);
      const matchedAlbum =
        results.albums.find(a => {
          const titleMatch = a.title.toLowerCase() === cleanAlbum.toLowerCase();
          if (cleanArtist && a.artist) {
            return titleMatch && a.artist.toLowerCase() === cleanArtist.toLowerCase();
          }
          return titleMatch;
        }) || results.albums[0];

      if (!matchedAlbum) {
        showToast(`Album "${cleanAlbum}" not found in Discover`);
        return;
      }

      const details = await fetchDiscoverAlbumDetails(matchedAlbum.id);
      if (!details) {
        showToast(`Failed to load details for "${cleanAlbum}"`);
        return;
      }
      const node = discoverAlbumToNode(details);
      setDiscoverNode(node);
      selectNode(node);
      showToast(`Opened "${details.title}" in Discover`);
    } catch (err) {
      console.warn('handleNavigateToAlbum error:', err);
      showToast(`Failed to navigate to "${cleanAlbum}"`);
    }
  };

  const handleJumpToAlbum = async (track: Track) => {
    if (!track) return;
    let albumNode: LibraryNode | null = null;
    if (track.node_id && !isRecentlyPlayedNodeId(track.node_id) && !track.node_id.startsWith('discover:')) {
      albumNode = findNodeById(tree, track.node_id);
    }
    if (!albumNode && track.al) {
      albumNode = findAlbumInLibrary(tree, track.al, track.a);
    }

    if (albumNode) {
      const existingWs = workspaces.find(ws => ws.nodeId === albumNode!.id);
      if (existingWs) {
        switchWorkspace(existingWs.id);
        const path = findNodePath(tree, albumNode.id) || [];
        setOpenNodes(prev => {
          const next = { ...prev };
          for (const p of path) next[p.id] = true;
          return next;
        });
        showToast(`Switched to workspace "${albumNode.name}"`);
      } else {
        selectNode(albumNode);
        showToast(`Opened album "${albumNode.name}"`);
      }
    } else {
      await handleNavigateToAlbum(track.al || track.t, track.a);
    }
  };

  const handleSyncDeezerRecentlyPlayed = async (): Promise<{ success: boolean; count: number; error?: string; message?: string }> => {
    if (isSyncingHistory) return { success: false, count: 0, message: 'Sync already in progress' };
    setIsSyncingHistory(true);
    showToast('Syncing Deezer recently played history...');
    try {
      const res = await syncDeezerRecentlyPlayed(deezerSession?.arl, true);
      if (res.code === 'ARL_EXPIRED') markDeezerArlExpired();
      if (res.success) {
        if (res.count > 0) {
          showToast(`Recently Played synced (${res.count} tracks)`);
        } else {
          showToast(res.message || 'Recently played is up to date (no new tracks)');
        }
        await loadTree(activeNodeIdRef.current || undefined);
        return { success: true, count: res.count, message: res.message };
      } else {
        const errMsg = res.error || 'Failed to sync recently played';
        showToast(errMsg);
        return { success: false, count: 0, error: errMsg };
      }
    } catch (err: any) {
      console.error('Failed to sync Deezer recently played:', err);
      const errMsg = err?.message || 'Failed to sync Deezer recently played';
      showToast(errMsg);
      return { success: false, count: 0, error: errMsg };
    } finally {
      setIsSyncingHistory(false);
    }
  };

  // Periodic Deezer Recently Played Sync Loop (45s+ rate limit compliant)
  useEffect(() => {
    if (!appSettings.syncDeezerRecentlyPlayed || !deezerSession?.isLinked || !deezerSession?.arl || deezerSession.expired) {
      return;
    }

    let isMounted = true;
    const runSync = async () => {
      try {
        const res = await syncDeezerRecentlyPlayed(deezerSession.arl);
        if (isMounted && res.code === 'ARL_EXPIRED') markDeezerArlExpired();
        if (isMounted && res.success) {
          await loadTree(activeNodeIdRef.current || undefined);
        }
      } catch (err: any) {
        console.warn('[Deezer Recently Played periodic sync warning]', err?.message);
      }
    };

    // Initial sync
    runSync();

    // 90s interval strictly within rate limits
    const intervalId = setInterval(runSync, 90 * 1000);

    return () => {
      isMounted = false;
      clearInterval(intervalId);
    };
  }, [appSettings.syncDeezerRecentlyPlayed, deezerSession?.isLinked, deezerSession?.arl, deezerSession?.expired]);

  const closeWorkspace = (wsId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    closeTabs([wsId]);
  };

  // Reordering: a tab dragged over another lands on the side of it the pointer is on
  const tabDropSide = (e: React.DragEvent): 'before' | 'after' => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return e.clientX < r.left + r.width / 2 ? 'before' : 'after';
  };

  const handleWorkspaceChipDragOver = (e: React.DragEvent, wsId: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (draggingTabIdRef.current) {
      e.dataTransfer.dropEffect = 'move';
      const side = tabDropSide(e);
      if (draggingTabIdRef.current === wsId) {
        if (tabDropMark) setTabDropMark(null);
      } else if (tabDropMark?.wsId !== wsId || tabDropMark.side !== side) {
        setTabDropMark({ wsId, side });
      }
      return;
    }
    e.dataTransfer.dropEffect = 'copy';
    if (isWorkspaceDropTarget !== wsId) {
      setIsWorkspaceDropTarget(wsId);
    }
  };

  const handleWorkspaceChipDragEnter = (e: React.DragEvent, wsId: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (draggingTabIdRef.current) return;
    setIsWorkspaceDropTarget(wsId);
    if (dragHoverTimeoutRef.current) clearTimeout(dragHoverTimeoutRef.current);
    // Spring-loaded workspace hover switch: 180ms feels instantaneous and responsive
    dragHoverTimeoutRef.current = setTimeout(() => {
      isSwitchingWorkspaceDragRef.current = true;
      switchWorkspace(wsId, true);
      setTimeout(() => {
        isSwitchingWorkspaceDragRef.current = false;
      }, 350);
    }, 180);
  };

  const handleWorkspaceChipDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const currentTarget = e.currentTarget as HTMLElement;
    const related = e.relatedTarget as Node | null;
    if (related && currentTarget.contains(related)) {
      return; // Still inside chip
    }
    if (dragHoverTimeoutRef.current) {
      clearTimeout(dragHoverTimeoutRef.current);
      dragHoverTimeoutRef.current = null;
    }
    setIsWorkspaceDropTarget(null);
  };

  const handleWorkspaceChipDrop = async (e: React.DragEvent, wsId: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (dragHoverTimeoutRef.current) {
      clearTimeout(dragHoverTimeoutRef.current);
      dragHoverTimeoutRef.current = null;
    }
    setIsWorkspaceDropTarget(null);

    const draggedTabId = draggingTabIdRef.current;
    if (draggedTabId) {
      draggingTabIdRef.current = null;
      setTabDropMark(null);
      if (draggedTabId === wsId) return;
      const side = tabDropSide(e);
      setWorkspaces(prev => {
        const targetIdx = prev.findIndex(w => w.id === wsId);
        return targetIdx === -1 ? prev : moveTab(prev, draggedTabId, side === 'before' ? targetIdx : targetIdx + 1);
      });
      return;
    }

    const targetWs = workspaces.find(w => w.id === wsId);
    if (!targetWs) return;
    const targetNode = findNodeById(tree, targetWs.nodeId);
    if (!targetNode) {
      if (isNonLibraryPageId(targetWs.nodeId)) showToast(`"${describeTab(targetWs).title}" can't hold tracks or crates`);
      return;
    }

    // Switch to target workspace
    switchWorkspace(wsId);

    // 0. Dropped item from music search panel
    if (await handleSearchItemDrop(e, targetNode)) {
      return;
    }

    const trackIds = getDraggedTrackIds(e);
    const nodeIds = getDraggedNodeIds(e);

    if (trackIds.length > 0) {
      try {
        await moveTracksBatch(trackIds, targetNode.id);
        showToast(`Moved ${trackIds.length} track${trackIds.length > 1 ? 's' : ''} into "${targetNode.name}"`);
        clearDragState();
        setSelectedTrackIds(new Set());
        await loadTree(targetNode.id);
      } catch (err: any) {
        showToast(err?.message || 'Failed to move tracks into workspace');
        clearDragState();
      }
      return;
    }

    if (nodeIds.length > 0) {
      const validIds = nodeIds.filter(
        id => id !== targetNode.id && !isDescendant(tree, id, targetNode.id)
      );
      if (validIds.length === 0) {
        showToast('Cannot move a container into its own subfolder');
        clearDragState();
        return;
      }
      try {
        await Promise.all(validIds.map(id => updateNode(id, { parent_id: targetNode.id })));
        const label = validIds.length === 1
          ? `"${findNodeById(tree, validIds[0])?.name || 'Container'}"`
          : `${validIds.length} containers`;
        showToast(`Moved ${label} into "${targetNode.name}"`);
        clearDragState();
        setSelectedNodeIds(new Set());
        await loadTree(targetNode.id);
      } catch (err: any) {
        showToast(err?.message || 'Failed to move container into workspace');
        clearDragState();
      }
      return;
    }

    clearDragState();
  };

  // Workspace Dock Tray Drag & Drop (Drop containers or tracks into workspace drawer to open as new workspace window)
  const handleWorkspaceTrayDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (draggingTabIdRef.current) {
      e.dataTransfer.dropEffect = 'move';
      return;
    }
    e.dataTransfer.dropEffect = 'copy';
    if (!isDockTrayDropTarget) {
      setIsDockTrayDropTarget(true);
    }
  };

  const handleWorkspaceTrayDragLeave = (e: React.DragEvent) => {
    const related = e.relatedTarget as Node | null;
    if (related && (e.currentTarget as Node).contains(related)) {
      return;
    }
    setIsDockTrayDropTarget(false);
  };

  const handleWorkspaceTrayDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDockTrayDropTarget(false);
    setIsWorkspaceDropTarget(null);

    // A tab dropped on the empty end of the strip moves to the end of its group
    const draggedTabId = draggingTabIdRef.current;
    if (draggedTabId) {
      draggingTabIdRef.current = null;
      setTabDropMark(null);
      setWorkspaces(prev => moveTab(prev, draggedTabId, prev.length));
      return;
    }

    const nodeIds = getDraggedNodeIds(e);
    const trackIds = getDraggedTrackIds(e);

    // If containers/nodes dropped from lib drawer or item UI table:
    if (nodeIds.length > 0) {
      const nodesToOpen = nodeIds.map(id => findNodeById(tree, id)).filter(Boolean) as LibraryNode[];
      if (nodesToOpen.length > 0) {
        nodesToOpen.forEach((node, idx) => {
          openInNewWorkspace(node, idx === nodesToOpen.length - 1);
        });
        clearDragState();
        return;
      }
    }

    // If tracks dropped from item UI table:
    if (trackIds.length > 0) {
      const firstTrack = activeFlatTracks.find(t => trackIds.includes(t.id));
      if (firstTrack?.al) {
        const albumNode = allContainers.find(
          c => c.type === 'Album' && c.name.toLowerCase() === firstTrack.al.toLowerCase()
        );
        if (albumNode) {
          openInNewWorkspace(albumNode);
          clearDragState();
          return;
        }
      }
      if (activeNode) {
        openInNewWorkspace(activeNode);
        clearDragState();
        return;
      }
    }

    clearDragState();
  };

  // Double-click a floating drawer's header to roll it up into the header, and again to roll it back down
  const handleLibHeaderDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input')) return;
    if (libDockSide !== 'floating') return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    if (!libShaded) {
      // Header row + the window's 1px border on each side
      setLibShadeHeight(Math.ceil(e.currentTarget.getBoundingClientRect().height) + 2);
    }
    setLibShaded(prev => !prev);
  };

  // The Index window's header: double-click rolls it up to the header, and again rolls it back down
  const indexFullHeightRef = useRef(420);
  const indexShadedRef = useRef(indexShaded);
  indexShadedRef.current = indexShaded;
  const handleIndexHeaderDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input')) return;
    // A sidebar neither rolls up nor moves
    if (isIndexSidebar) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    if (!indexShaded) {
      setIndexShadeHeight(Math.ceil(e.currentTarget.getBoundingClientRect().height) + 2);
      indexFullHeightRef.current = indexWindowRef.current?.getBoundingClientRect().height ?? 420;
    } else {
      // Rolled up near the bottom: rise so the whole window fits when it rolls back down
      const fullH = indexFullHeightRef.current;
      setIndexPos(prev => (prev ? { x: prev.x, y: Math.max(EDGE, Math.min(prev.y, window.innerHeight - EDGE - fullH)) } : prev));
    }
    setIndexShaded(prev => !prev);
  };

  // Navigational Submenu Drag & Move with Screen Clamping, Edge Snapping to Left/Right Real Sidebar
  const handleLibDragStart = (e: React.MouseEvent) => {
    if (e.button !== 0 || appSettings.lockFloatingElements) return;
    const target = e.target as HTMLElement;
    if (target.closest('input') || target.closest('button')) return;

    e.preventDefault();
    e.stopPropagation();

    const libEl = dropdownContainerRef.current;
    if (!libEl) return;
    const rect = libEl.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;

    let moved = false;

    const handleMouseMove = (moveEv: MouseEvent) => {
      moveEv.preventDefault();
      // A click on the header must not detach the window from the dock
      if (!moved) {
        if (Math.hypot(moveEv.clientX - e.clientX, moveEv.clientY - e.clientY) < 5) return;
        moved = true;
        isDraggingMenuRef.current = true;
        setIsInteracting(true);
      }
      setMenuPosition(
        clampToArea(
          { x: moveEv.clientX - offsetX, y: moveEv.clientY - offsetY },
          { w: rect.width, h: rect.height },
          drawerArea
        )
      );

      // Edge snapping detection (left or right dock)
      if (windowSize.w < NARROW_WIDTH) return;
      if (moveEv.clientX <= 56) {
        setSnapGhostSide('left');
      } else if (moveEv.clientX >= window.innerWidth - 56) {
        setSnapGhostSide('right');
      } else {
        setSnapGhostSide(null);
      }
    };

    const handleMouseUp = (upEv: MouseEvent) => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      if (!moved) return;

      if (windowSize.w < NARROW_WIDTH) {
        setSnapGhostSide(null);
      } else if (upEv.clientX <= 56) {
        setLibDockSide('left');
        setMenuPosition(null);
        setSnapGhostSide(null);
        try {
          localStorage.setItem('fmsort_lib_dock_side', 'left');
        } catch {}
      } else if (upEv.clientX >= window.innerWidth - 56) {
        setLibDockSide('right');
        setMenuPosition(null);
        setSnapGhostSide(null);
        try {
          localStorage.setItem('fmsort_lib_dock_side', 'right');
        } catch {}
      } else {
        setSnapGhostSide(null);
      }

      setTimeout(() => {
        isDraggingMenuRef.current = false;
        setIsInteracting(false);
      }, 60);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Undock a docked sidebar by dragging its header away from the edge (not while Sidebar drawers keeps it docked)
  const handleDockedHeaderDragStart = (e: React.MouseEvent) => {
    if (e.button !== 0 || appSettings.lockFloatingElements || sidebarSetting !== 'off') return;
    const target = e.target as HTMLElement;
    if (target.closest('input') || target.closest('button')) return;

    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    let hasUndocked = false;

    const handleMouseMove = (moveEv: MouseEvent) => {
      const dx = Math.abs(moveEv.clientX - startX);
      const dy = Math.abs(moveEv.clientY - startY);
      if (!hasUndocked && (dx > 16 || dy > 16)) {
        hasUndocked = true;
        setLibDockSide('floating');
        isDraggingMenuRef.current = true;
        setIsInteracting(true);
      }

      if (hasUndocked) {
        // The sidebar being undocked frees its edge, so the whole window is available
        setMenuPosition(
          clampToArea(
            { x: moveEv.clientX - 140, y: moveEv.clientY - 20 },
            { w: LIBRARY_WIDTH, h: Math.min(userLibHeight ?? contentLibHeight, windowSize.h - 20) },
            { left: 0, top: 0, right: windowSize.w, bottom: windowSize.h }
          )
        );

        if (moveEv.clientX <= 56) {
          setSnapGhostSide('left');
        } else if (moveEv.clientX >= window.innerWidth - 56) {
          setSnapGhostSide('right');
        } else {
          setSnapGhostSide(null);
        }
      }
    };

    const handleMouseUp = (upEv: MouseEvent) => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);

      if (hasUndocked) {
        if (upEv.clientX <= 56) {
          setLibDockSide('left');
          setMenuPosition(null);
          try {
            localStorage.setItem('fmsort_lib_dock_side', 'left');
          } catch {}
        } else if (upEv.clientX >= window.innerWidth - 56) {
          setLibDockSide('right');
          setMenuPosition(null);
          try {
            localStorage.setItem('fmsort_lib_dock_side', 'right');
          } catch {}
        } else {
          setLibDockSide('floating');
          try {
            localStorage.setItem('fmsort_lib_dock_side', 'floating');
          } catch {}
        }
        setSnapGhostSide(null);
        setTimeout(() => {
          isDraggingMenuRef.current = false;
          setIsInteracting(false);
        }, 60);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Resize docked sidebar width
  const handleSidebarResizeStart = (e: React.MouseEvent, side: 'left' | 'right') => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startW = libWidth;
    let latestW = startW;
    isResizingDrawerRef.current = true;
    setIsInteracting(true);

    const handleMouseMove = (moveEv: MouseEvent) => {
      moveEv.preventDefault();
      const deltaX = side === 'left' ? (moveEv.clientX - startX) : (startX - moveEv.clientX);
      const maxSidebarW = maxDockedLibraryWidth(
        window.innerWidth - (importModalOpen ? searchSidebarWidth : 0)
      );
      const newW = Math.max(220, Math.min(maxSidebarW, startW + deltaX));
      latestW = Math.round(newW);
      setMenuWidth(latestW);
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      try {
        localStorage.setItem('fmsort_docked_sidebar_width', String(latestW));
        localStorage.setItem('fmsort_lib_dock_side', side);
      } catch {}
      setTimeout(() => {
        isResizingDrawerRef.current = false;
        setIsInteracting(false);
      }, 60);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Resize the Index sidebar (Sidebar drawers) by its inner edge, as the docked library resizes
  const handleIndexSidebarResizeStart = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const side = indexSide;
    const startX = e.clientX;
    const startW = indexSideWidth;
    let latestW = startW;
    isResizingIndexRef.current = true;
    setIsInteracting(true);
    const handleMouseMove = (moveEv: MouseEvent) => {
      moveEv.preventDefault();
      const deltaX = side === 'left' ? moveEv.clientX - startX : startX - moveEv.clientX;
      const maxW = maxDockedLibraryWidth(window.innerWidth - (importModalOpen ? searchSidebarWidth : 0));
      latestW = Math.round(Math.max(220, Math.min(maxW, startW + deltaX)));
      setIndexSidebarWidth(latestW);
    };
    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      try {
        localStorage.setItem(INDEX_SIDEBAR_WIDTH_KEY, String(latestW));
      } catch {}
      setTimeout(() => {
        isResizingIndexRef.current = false;
        setIsInteracting(false);
      }, 60);
    };
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Workspace Drawer Independent Drag & Move with Screen Clamping
  const handleWsDragStart = (e: React.MouseEvent) => {
    if (e.button !== 0 || appSettings.lockFloatingElements) return;
    const target = e.target as HTMLElement;
    if (
      target.closest('input') ||
      target.closest('button') ||
      target.closest('.workspace-chip') ||
      target.closest('.selection-popup-bar')
    ) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    const dockEl = workspacesDockRef.current;
    if (!dockEl) return;
    const rect = dockEl.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    // Undocking the full-width bar hands back the small dock, so grab it near its left end
    const offsetX = isWsBar ? Math.min(startX - rect.left, 24) : startX - rect.left;
    const offsetY = startY - rect.top;
    let moved = false;
    let overBar = false;

    const isOverBarSlot = (x: number, y: number): boolean => {
      if (!wsBarSlot) return false;
      const slot = wsBarSlot.getBoundingClientRect();
      const pageTop = wsBarSlot.closest('.main-content-scroll')?.getBoundingClientRect().top ?? 0;
      const top = Math.max(slot.top, pageTop);
      return x >= slot.left && x <= slot.right && y >= top - 40 && y <= top + 48;
    };

    const handleMouseMove = (moveEv: MouseEvent) => {
      moveEv.preventDefault();
      if (!moved) {
        if (Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) < 5) return;
        moved = true;
        isDraggingWsRef.current = true;
        setIsInteractingWs(true);
        setWsDockMode('floating');
      }
      const size = workspacesDockRef.current?.getBoundingClientRect() ?? rect;
      setWsDrawerPosition(
        clampToArea(
          { x: moveEv.clientX - offsetX, y: moveEv.clientY - offsetY },
          { w: size.width, h: size.height },
          drawerArea
        )
      );
      overBar = isOverBarSlot(moveEv.clientX, moveEv.clientY);
      setWsDragPhase(overBar ? 'over-bar' : 'dragging');
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      setWsDragPhase('idle');
      if (overBar) {
        setWsDockMode('bar');
        setWsDrawerPosition(null);
      }
      setTimeout(() => {
        isDraggingWsRef.current = false;
        setIsInteractingWs(false);
      }, 60);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Library Window Vertical Resizing from Any Corner
  const handleLibResizeStart = (
    e: React.MouseEvent,
    corner: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    isResizingDrawerRef.current = true;
    setIsInteracting(true);

    const startY = e.clientY;
    const startHeight = libAt.height;
    const fromTop = corner.startsWith('top');
    // Attached windows keep their anchored edge, and only the free edge has handles
    const maxHeight = menuPosition
      ? fromTop
        ? libAt.y + startHeight - 10
        : windowSize.h - 10 - libAt.y
      : libAt.side === 'above'
        ? libAt.y + startHeight - 10
        : windowSize.h - 10 - libAt.y;

    const handleMouseMove = (moveEv: MouseEvent) => {
      moveEv.preventDefault();
      const deltaY = moveEv.clientY - startY;
      const height = Math.round(
        Math.max(MIN_LIBRARY_HEIGHT, Math.min(maxHeight, startHeight + (fromTop ? -deltaY : deltaY)))
      );
      setUserLibHeight(height);
      if (menuPosition && fromTop) {
        setMenuPosition({ x: libAt.x, y: libAt.y + startHeight - height });
      }
    };

    const handleMouseUp = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      setTimeout(() => {
        isResizingDrawerRef.current = false;
        setIsInteracting(false);
      }, 50);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
  };

  // Folders without a saved thumbnail URL (made before crate-art URLs existed, or by the server)
  // get the one they are already showing saved, so it stays put across renames and browsers.
  const persistedFolderArtRef = useRef<Set<string>>(new Set());
  const persistFolderArt = async (nodes: LibraryNode[]) => {
    for (const n of nodes) {
      if (
        n.type === 'Folder' &&
        !n.cover_url &&
        !isSystemNode(n.id) &&
        !persistedFolderArtRef.current.has(n.id)
      ) {
        persistedFolderArtRef.current.add(n.id);
        try {
          await updateNode(n.id, { cover_url: folderArtUrl(n) });
        } catch (err) {
          console.warn('Could not save folder thumbnail:', err);
        }
      }
      if (n.children?.length) await persistFolderArt(n.children);
    }
  };

  const loadTree = async (preferredNodeId?: string) => {
    try {
      await clientEnsureSystemItems().catch(() => {});
      const fetched = await fetchTree();
      const data = showRecentlyPlayedRef.current ? fetched : fetched.filter(n => !isRecentlyPlayedNodeId(n.id));
      setTree(data);
      void persistFolderArt(data);

      const curWsId = activeWorkspaceIdRef.current || activeWorkspaceId;
      const curActiveNodeId = activeNodeIdRef.current || activeNodeId;

      let targetId = '';
      const onProfileUrl = isProfilePathname(window.location.pathname) || isProfileModeRef.current;
      if (preferredNodeId && (findNodeById(data, preferredNodeId) || preferredNodeId.startsWith('discover:') || isProfileNode(preferredNodeId))) {
        targetId = preferredNodeId;
      } else if (curActiveNodeId && (findNodeById(data, curActiveNodeId) || curActiveNodeId.startsWith('discover:') || isProfileNode(curActiveNodeId))) {
        targetId = curActiveNodeId;
      } else if (onProfileUrl) {
        targetId = LOCAL_PROFILE_NODE_ID;
      } else {
        const curWs = workspaces.find(w => w.id === curWsId);
        if (curWs && curWs.nodeId && findNodeById(data, curWs.nodeId)) {
          targetId = curWs.nodeId;
        } else {
          const historyNodeId = window.history.state?.nodeId;
          if (historyNodeId && findNodeById(data, historyNodeId)) {
            targetId = historyNodeId;
          } else if (data.length > 0) {
            targetId = data[0].id;
          }
        }
      }

      if (targetId) {
        setActiveNodeId(targetId);
        activeNodeIdRef.current = targetId;
        setWorkspaces(prev => {
          const updated = prev.map(ws => {
            // Tabs holding a page outside the library (profiles, Media, Discover) keep it
            if (ws.id === curWsId && !onProfileUrl && !isProfileNode(targetId) && !(isNonLibraryPageId(ws.nodeId) && ws.nodeId !== targetId)) {
              return {
                ...ws,
                nodeId: targetId,
                history: ws.history.length === 0 ? [targetId] : ws.history,
              };
            }
            if ((!ws.nodeId || (!findNodeById(data, ws.nodeId) && !isNonLibraryPageId(ws.nodeId))) && data.length > 0) {
              return {
                ...ws,
                nodeId: data[0].id,
                history: ws.history.length === 0 ? [data[0].id] : ws.history,
              };
            }
            // A crate that isn't in this library (an empty one): the tab shows the library itself
            if (ws.nodeId && data.length === 0 && !isNonLibraryPageId(ws.nodeId)) {
              return { ...ws, nodeId: '', label: undefined, cover: undefined };
            }
            return ws;
          });
          try {
            localStorage.setItem('fmsort_workspaces', JSON.stringify(updated));
          } catch {}
          return updated;
        });
        window.history.replaceState(
          { nodeId: targetId, inProfile: onProfileUrl, workspaceId: curWsId, depth: navDepthRef.current },
          '',
          window.location.pathname
        );
      }
    } catch (err) {
      console.error('Failed to load library:', err);
    } finally {
      setLoading(false);
    }
  };

  // Redirect legacy /media slug cleanly to the in-app Media tab and warm wire cache in background
  useEffect(() => {
    if (typeof window !== 'undefined' && isMediaPathname(window.location.pathname)) {
      window.history.replaceState(
        { inMedia: true, workspaceId: activeWorkspaceIdRef.current, time: Date.now(), depth: navDepthRef.current },
        '',
        getAppRootPathname()
      );
    }
    prefetchMediaNews();
  }, []);

  // Profile addresses: your own is /<username>; anyone else's opens their public profile
  const ownUsername = authAuthenticated ? authUser?.username || '' : '';
  useEffect(() => {
    ownProfileSlug = ownUsername;
    if (!ownUsername) return;
    const path = window.location.pathname;
    if (usernameFromPath(path) === ownUsername) {
      setPublicProfileSlugState(prev => (prev === ownUsername ? '' : prev));
      if (!isProfileModeRef.current) navigateToProfile(false);
    } else if (isProfileModeRef.current && /^\/profile\/?$/.test(path)) {
      window.history.replaceState(window.history.state, '', `/${ownUsername}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownUsername]);

  const openLiveRef = useRef<(d: OpenLiveDetail) => void>(() => {});
  openLiveRef.current = d => {
    const target = d.event || 'home';
    if (d.newTab) openPageInNewTab(livePageId(target), { switchTo: false, label: d.event ? 'Show' : 'Live' });
    else navigateToLive(target);
  };
  useEffect(() => {
    const on = (e: Event) => openLiveRef.current((e as CustomEvent<OpenLiveDetail>).detail || {});
    window.addEventListener(OPEN_LIVE_EVENT, on);
    return () => window.removeEventListener(OPEN_LIVE_EVENT, on);
  }, []);

  const openProfileRef = useRef<(username: string) => void>(() => {});
  openProfileRef.current = (raw: string) => {
    const username = String(raw || '').toLowerCase();
    if (!username) return;
    if (username !== ownProfileSlug && hasUnsavedChanges()) {
      guardUnsaved(() => openProfileRef.current(raw));
      return;
    }
    if (username === ownProfileSlug) {
      navigateToProfile();
      return;
    }
    isMediaModeRef.current = false;
    setIsMediaMode(false);
    isProfileModeRef.current = false;
    setIsProfileMode(false);
    setPublicProfileSlug(username);
    if (!isMenuPinnedRef.current && libDockSide === 'floating') setTreeDropdownOpen(false);
    // The Index is a pinned floating drawer: it stays open while you navigate
    window.history.pushState(
      { publicProfile: username, workspaceId: activeWorkspaceIdRef.current, time: Date.now(), depth: ++navDepthRef.current },
      '',
      `/${username}`
    );
  };
  // Social pieces open, play and add music, and open Index pages, through window events
  const socialMusicRef = useRef<{ open: (r: MusicRef) => void; play: (r: MusicRef) => void; add: (r: MusicRef) => void }>(null!);
  socialMusicRef.current = {
    open: r => {
      if (r.type === 'artist') void handleNavigateToArtist(r.name);
      else if (r.type === 'album') void handleNavigateToAlbum(r.name, r.artist);
      else if (r.album) void handleNavigateToAlbum(r.album, r.artist);
      else if (r.artist) void handleNavigateToArtist(r.artist);
    },
    play: r => {
      const t: Track = {
        id: -Math.floor(Math.random() * 1e9) - 1,
        node_id: 'social:inbox',
        t: r.name,
        a: r.artist,
        al: r.album || '',
        y: 0,
        f: 'Digital',
        c: '—',
        bc: '—',
        mb: r.mbid || '',
        isrc: r.isrc || '',
        len: 0,
        bpm: 0,
        key: '',
        sort_order: 0,
        cover_url: r.cover || '',
      };
      playerService.playTrack(t, [t], deezerSession?.arl);
    },
    add: async r => {
      const crates = getAllNodes(tree).filter(n => !isSystemNode(n.id) && !n.id.startsWith('discover:') && n.type !== 'Artist' && n.type !== 'Album' && n.type !== 'Profile');
      if (!crates.length) {
        await alertDialog({ title: 'No crates yet', message: 'Make a crate in your library first, then add this to it.' });
        return;
      }
      const pick = await choiceDialog({
        title: `Add “${r.name}” to…`,
        choices: crates.slice(0, 30).map(n => ({ value: n.id, label: n.name, hint: n.type })),
        confirmLabel: 'Add',
      });
      if (!pick) return;
      try {
        await createTrack(pick.choice, { t: r.name, a: r.artist, al: r.album || '', isrc: r.isrc || '', mb: r.mbid || '', f: 'Digital', cover_url: r.cover || '' });
        await loadTree();
      } catch (err) {
        await alertDialog({ title: 'Not added', message: err instanceof Error ? err.message : 'That didn’t work. Try again.' });
      }
    },
  };
  useEffect(() => {
    const open = (e: Event) => socialMusicRef.current.open((e as CustomEvent<MusicRef>).detail);
    const play = (e: Event) => socialMusicRef.current.play((e as CustomEvent<MusicRef>).detail);
    const add = (e: Event) => void socialMusicRef.current.add((e as CustomEvent<MusicRef>).detail);
    const index = (e: Event) => openIndexPageRef.current(String((e as CustomEvent).detail || 'home') as IndexPageId);
    window.addEventListener(OPEN_MUSIC_EVENT, open);
    window.addEventListener(PLAY_MUSIC_EVENT, play);
    window.addEventListener(ADD_MUSIC_EVENT, add);
    window.addEventListener('yama:open-index', index);
    // A former modal closed itself (saved, cancelled): back to its parent page, or the hub
    const backFrom = (e: Event) => {
      const parent = String((e as CustomEvent).detail || 'home') as IndexPageId;
      if (indexPageRef.current === 'tool') goIndexPageRef.current(parent, 'back');
    };
    window.addEventListener('yama:index-back-from', backFrom);
    return () => {
      window.removeEventListener('yama:index-back-from', backFrom);
      window.removeEventListener(OPEN_MUSIC_EVENT, open);
      window.removeEventListener(PLAY_MUSIC_EVENT, play);
      window.removeEventListener(ADD_MUSIC_EVENT, add);
      window.removeEventListener('yama:open-index', index);
    };
  }, []);
  useEffect(() => {
    const onOpen = (e: Event) => openProfileRef.current(String((e as CustomEvent).detail || ''));
    const onOpenTab = (e: Event) => {
      const detail = (e as CustomEvent<{ username?: string; switchTo?: boolean }>).detail || {};
      openProfileInNewTabRef.current(String(detail.username || ''), Boolean(detail.switchTo));
    };
    // Signed in, "sign in" means the account: Index › Account
    const onSignIn = () => (authAuthenticatedRef.current ? openIndexPageRef.current('account') : setAuthModalOpen(true));
    window.addEventListener(OPEN_PROFILE_EVENT, onOpen);
    window.addEventListener(OPEN_PROFILE_TAB_EVENT, onOpenTab);
    window.addEventListener(SIGN_IN_EVENT, onSignIn);
    // Report from a profile: Index › Settings › Privacy › Report
    const onReport = () => {
      setSettingsSection('privacy');
      openIndexPageRef.current('report');
    };
    window.addEventListener(OPEN_REPORT_EVENT, onReport);
    // "Edit profile" on your own public page: your profile opens with its editor
    const onEditProfile = () => {
      pendingProfileEditRef.current = true;
      setProfileTab('overview');
      setEditingLocalProfile(true);
    };
    window.addEventListener(EDIT_PROFILE_EVENT, onEditProfile);
    return () => {
      window.removeEventListener(EDIT_PROFILE_EVENT, onEditProfile);
      window.removeEventListener(OPEN_REPORT_EVENT, onReport);
      window.removeEventListener(OPEN_PROFILE_EVENT, onOpen);
      window.removeEventListener(OPEN_PROFILE_TAB_EVENT, onOpenTab);
      window.removeEventListener(SIGN_IN_EVENT, onSignIn);
    };
  }, []);

  // Swipe from the left edge to go back (iOS home-screen app and the native shell, where the browser has no
  // swipe of its own): an Index page back one level, the main page back through the tab's history
  useEdgeSwipeBack(start => {
    const ix = start.closest('.ix-drawer-panel');
    if (ix) {
      const page = ix.querySelector<HTMLElement>('.ix-drawer-page');
      return indexPage !== 'home' && page ? { moving: page, onBack: goIndexBack } : null;
    }
    const main = mainScrollRef.current;
    if (!main || !main.contains(start)) return null;
    const depth = window.history.state?.depth;
    return typeof depth === 'number' && depth > 0 ? { moving: main, onBack: () => window.history.back(), slideIn: true } : null;
  });

  // Browser Back/Forward navigation
  useEffect(() => {
    // Back/Forward belong to the tab you are on, as in a browser: they step through that tab's own
    // history and never switch to (or load a page into) another tab. The browser's entries only count steps.
    const handlePopState = (e: PopStateEvent) => {
      const prevDepth = navDepthRef.current;
      const depth = typeof e.state?.depth === 'number' ? e.state.depth : 0;
      navDepthRef.current = depth;
      if (isMediaPathname(window.location.pathname)) {
        navigateToMedia(false);
        window.history.replaceState(
          { inMedia: true, workspaceId: activeWorkspaceIdRef.current, time: Date.now(), depth },
          '',
          getAppRootPathname()
        );
        return;
      }
      const ws = workspaces.find(w => w.id === activeWorkspaceIdRef.current);
      if (!ws) return;
      if (!stepTabHistoryIn(workspaces, ws, depth - prevDepth)) {
        // Nothing to step to in this tab: it stays on its page, and the address follows it
        showTabPage(ws);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [tree, workspaces]);

  /** Settings belong to the account, or to this browser when signed out. */
  const loadSettings = (): Promise<void> => {
    return fetchSettings()
      .then(s => {
        if (typeof s.statusEnabled === 'boolean') {
          setStatusEnabled(s.statusEnabled);
          try {
            localStorage.setItem('fmsort_status_enabled', String(s.statusEnabled));
          } catch {}
        }
        if (Array.isArray(s.completedAlbumKeys)) {
          setCompletedAlbumKeys(new Set(s.completedAlbumKeys));
          try {
            localStorage.setItem('fmsort_completed_album_keys', JSON.stringify(s.completedAlbumKeys));
          } catch {}
        }
        if (Array.isArray(s.completionFolderIds)) {
          setCompletionFolderIds(new Set(s.completionFolderIds));
          try {
            localStorage.setItem('fmsort_completion_folder_ids', JSON.stringify(s.completionFolderIds));
          } catch {}
        }
        setAppSettings(prev => {
          const next = { ...prev };
          const dirty = dirtyRateSettingKeysRef.current;
          if (!dirty.has('rateModeEnabled') && typeof s.rateModeEnabled === 'boolean') {
            next.rateModeEnabled = s.rateModeEnabled;
            try { localStorage.setItem('fmsort_rate_mode_enabled', String(s.rateModeEnabled)); } catch {}
          }
          if (!dirty.has('rateScale') && (s.rateScale === '5stars' || s.rateScale === '10pt' || s.rateScale === '100pt')) {
            next.rateScale = s.rateScale;
            try { localStorage.setItem('fmsort_rate_scale', s.rateScale); } catch {}
          }
          if (!dirty.has('rateShowCriteria') && typeof s.rateShowCriteria === 'boolean') {
            next.rateShowCriteria = s.rateShowCriteria;
            try { localStorage.setItem('fmsort_rate_show_criteria', String(s.rateShowCriteria)); } catch {}
          }
          if (!dirty.has('rateAutoShowColumns') && typeof s.rateAutoShowColumns === 'boolean') {
            next.rateAutoShowColumns = s.rateAutoShowColumns;
            try { localStorage.setItem('fmsort_rate_auto_show_columns', String(s.rateAutoShowColumns)); } catch {}
          }
          return next;
        });
        if (!dykStatsDirtyRef.current && s.dykStats && typeof s.dykStats === 'object') {
          setDykStats(s.dykStats);
          try {
            localStorage.setItem('fmsort_dyk_stats', JSON.stringify(s.dykStats));
          } catch {}
        }
      })
      .catch(err => console.warn('Could not load settings:', err));
  };

  useEffect(() => {
    const syncAuthAndData = async () => {
      const me = await fetchAuthMe();
      setAuthChecked(true);
      setSplash(prev => (me && !me.authenticated && (me.authRequired || prev !== 'closed') ? 'open' : 'closed'));
      if (me) {
        setAuthRequired(me.authRequired);
        switchTabsOwner(me.user, me.authenticated);
        setAuthAuthenticated(me.authenticated);
        setAuthUser(me.user);
        setRegistrationOpen(me.registrationOpen !== false);
        const accountProfile = (me.authenticated && me.profile) || null;
        writeStoredProfile(ACCOUNT_PROFILE_KEY, accountProfile);
        setLocalProfileCustom(accountProfile ?? readStoredProfile(LOCAL_PROFILE_KEY));
        if (me.authRequired && !me.authenticated) {
          setLoading(false);
          return;
        }
      }
      await loadDeezerSession(Boolean(me?.authenticated), true);
      loadTree();
      void loadSettings();
    };

    syncAuthAndData();

  }, []);

  // Connecting or disconnecting Deezer shows or hides Recently Played
  const prevDlinkedRef = useRef(isDlinked);
  useEffect(() => {
    if (prevDlinkedRef.current === isDlinked) return;
    prevDlinkedRef.current = isDlinked;
    void loadTree(activeNodeIdRef.current || undefined);
  }, [isDlinked]);

  // Library calls report failures here, so nothing looks saved when it is not
  const handleAuthChangeRef = useRef(handleAuthChange);
  handleAuthChangeRef.current = handleAuthChange;
  useEffect(() => {
    const onSessionEnded = (e: Event) => {
      setAuthNotice((e as CustomEvent<string>).detail);
      setAuthModalOpen(true);
      void handleAuthChangeRef.current({ user: null, authenticated: false });
    };
    let alerting = false; // one dialog, however many items of a batch failed
    const onSaveFailed = async (e: Event) => {
      if (alerting) return;
      alerting = true;
      await alertDialog({ title: 'Not saved', message: (e as CustomEvent<string>).detail });
      alerting = false;
    };
    window.addEventListener('fmsort:session-ended', onSessionEnded);
    window.addEventListener('fmsort:save-failed', onSaveFailed);
    return () => {
      window.removeEventListener('fmsort:session-ended', onSessionEnded);
      window.removeEventListener('fmsort:save-failed', onSaveFailed);
    };
  }, []);

  // Keep open Review drawers synchronized when tree refreshes
  const latestReviewNode = useMemo(() => {
    if (!reviewNodeTarget) return null;
    if (reviewNodeTarget.id.startsWith('discover:')) return reviewNodeTarget;
    return findNodeById(tree, reviewNodeTarget.id) || reviewNodeTarget;
  }, [tree, reviewNodeTarget]);

  const latestReviewTrack = useMemo(() => {
    if (!reviewTrackTarget) return null;
    return allLibraryTracks.find(t => t.id === reviewTrackTarget.id) || reviewTrackTarget;
  }, [allLibraryTracks, reviewTrackTarget]);

  const usedReviewTags = useMemo(() => collectUsedReviewTags(tree), [tree]);

  const showRateColumns = appSettings.rateModeEnabled && appSettings.rateAutoShowColumns;

  /** The columns the user chose, before fitting them to the width. */
  const isColumnChosen = useCallback(
    (col: ColumnDef): boolean => {
      if (col.key === 'title') return true;
      if (col.key === 'rating' || col.key === 'notes') {
        return showRateColumns && Boolean(visibleColumns[col.key]);
      }
      return Boolean(visibleColumns[col.key]);
    },
    [showRateColumns, visibleColumns]
  );
  const chosenColumnKeys = useMemo(() => COLUMNS.filter(isColumnChosen).map(c => c.key), [isColumnChosen]);
  // Measured widths include a possible vertical scrollbar; keep clear of it so rows never scroll sideways.
  const trackTableWidth = trackTableSize.w > 0 ? trackTableSize.w - 12 : 0;
  const readOnlyTableWidth = readOnlyTableSize.w > 0 ? readOnlyTableSize.w - 12 : 0;
  const trackTableFit = useMemo(() => fitColumns(chosenColumnKeys, trackTableWidth), [chosenColumnKeys, trackTableWidth]);
  const readOnlyTableFit = useMemo(() => fitColumns(chosenColumnKeys, readOnlyTableWidth), [chosenColumnKeys, readOnlyTableWidth]);

  /** Chosen and fits the main track table. */
  const isColumnShown = useCallback(
    (col: ColumnDef): boolean => trackTableFit.shown.includes(col.key),
    [trackTableFit]
  );

  const tableMinWidth = trackTableFit.minWidth;

  /** Widths for a table's <col>s. Title takes whatever is left, so it gets the room the dropped columns free up. */
  const columnWidthFor = (key: ColumnDef['key'], fit: ColumnFit, width: number): string | undefined => {
    const fixed = FIXED_COLUMN_WIDTHS[key];
    if (fixed) return `${fixed}px`;
    if (key === 'title') return undefined;
    const px = width > 0 ? flexColumnWidths(fit, width)[key] : undefined;
    if (px) return `${px}px`;
    return FLEXIBLE_COLUMN_SHARES[key]?.[showRateColumns ? 1 : 0];
  };

  // Rate Mode handlers
  const handleRateTrack = useCallback(
    async (track: Track, nextRating: number | null) => {
      if (track.id < 0 || isRecentlyPlayedNodeId(track.node_id) || track.node_id?.startsWith('discover:')) {
        return;
      }
      try {
        await updateTrack(track.id, {
          rating: nextRating,
          rated_at: nextRating !== null ? new Date().toISOString() : null,
        });
        await loadTree(activeNodeIdRef.current || undefined);
      } catch (err) {
        console.warn('Failed to update track rating:', err);
      }
    },
    []
  );

  const handleBatchRateTracks = useCallback(
    async (trackIds: number[], nextRating: number | null) => {
      const safeIds = trackIds.filter(id => id > 0);
      if (safeIds.length === 0) return;
      try {
        await batchReviewTracks(safeIds, {
          rating: nextRating,
          rated_at: nextRating !== null ? new Date().toISOString() : null,
        });
        await loadTree(activeNodeIdRef.current || undefined);
      } catch (err) {
        console.warn('Failed to batch rate tracks:', err);
      }
    },
    []
  );

  const handleToggleTrackStandout = useCallback(
    async (track: Track) => {
      if (track.id < 0 || isRecentlyPlayedNodeId(track.node_id) || track.node_id?.startsWith('discover:')) {
        return;
      }
      try {
        await updateTrack(track.id, {
          is_pick: !track.is_pick,
          rated_at: new Date().toISOString(),
        });
        await loadTree(activeNodeIdRef.current || undefined);
      } catch (err) {
        console.warn('Failed to toggle standout:', err);
      }
    },
    []
  );

  const openTrackNote = useCallback(
    (track: Track, button: HTMLElement, readOnly: boolean) => {
      setNoteTarget({
        subject: {
          key: `track:${track.id}`,
          kind: 'track',
          title: track.t || 'Untitled',
          subtitle: [track.a, track.al].filter(Boolean).join(' · '),
          coverUrl: track.cover_url,
          coverSeed: track.al || track.t || track.a,
          ratingLabel: isRated(track.rating) ? formatRatingShort(track.rating, appSettings.rateScale) : null,
          note: track.review_notes || '',
        },
        anchor: button.getBoundingClientRect(),
        readOnly,
        trackId: track.id,
      });
    },
    [appSettings.rateScale]
  );

  const openNodeNote = useCallback(
    (node: LibraryNode, button: HTMLElement, readOnly: boolean) => {
      setNoteTarget({
        subject: {
          key: `node:${node.id}`,
          kind: node.type === 'Artist' ? 'artist' : 'album',
          title: node.name,
          subtitle: node.type === 'Album' ? node.tracks?.[0]?.a || undefined : undefined,
          coverUrl: node.cover_url || node.tracks?.[0]?.cover_url || null,
          coverSeed: node.name,
          ratingLabel: isRated(node.rating) ? formatRatingShort(node.rating, appSettings.rateScale) : null,
          note: node.review_notes || '',
        },
        anchor: button.getBoundingClientRect(),
        readOnly,
        nodeId: node.id,
      });
    },
    [appSettings.rateScale]
  );

  const saveNote = useCallback(async (note: string) => {
    const target = noteTargetRef.current;
    if (!target) return;
    if (target.trackId !== undefined) await updateTrack(target.trackId, { review_notes: note });
    else if (target.nodeId) await updateNode(target.nodeId, { review_notes: note });
    await loadTree(activeNodeIdRef.current || undefined);
  }, []);
  const noteTargetRef = useRef(noteTarget);
  noteTargetRef.current = noteTarget;

  const handleBatchSetTracksStandout = useCallback(
    async (trackIds: number[], isStandout: boolean) => {
      const safeIds = trackIds.filter(id => id > 0);
      if (safeIds.length === 0) return;
      try {
        await batchReviewTracks(safeIds, {
          is_pick: isStandout,
          rated_at: new Date().toISOString(),
        });
        await loadTree(activeNodeIdRef.current || undefined);
      } catch (err) {
        console.warn('Failed to batch update standouts:', err);
      }
    },
    []
  );

  const handleRateNode = useCallback(
    async (node: LibraryNode, nextRating: number | null) => {
      if (!isReviewableNode(node) || node.id.startsWith('discover:')) return;
      try {
        await updateNode(node.id, {
          rating: nextRating,
          rated_at: nextRating !== null ? new Date().toISOString() : null,
        });
        await loadTree(activeNodeIdRef.current || undefined);
      } catch (err) {
        console.warn('Failed to update container rating:', err);
      }
    },
    []
  );

  const handleCopyNodeReviewMarkdown = useCallback(
    (node: LibraryNode) => {
      const path = findNodePath(tree, node.id) || [];
      const parentArtist = path.length > 1 && path[path.length - 2]?.type === 'Artist' ? path[path.length - 2].name : undefined;
      const md = generateReviewMarkdown(node, appSettings.rateScale, parentArtist);
      navigator.clipboard.writeText(md);
      setHeroMdCopied(true);
      setTimeout(() => setHeroMdCopied(false), 1800);
    },
    [tree, appSettings.rateScale]
  );

  useEffect(() => {
    try {
      localStorage.setItem('fmsort_cols', JSON.stringify(visibleColumns));
    } catch (e) {
      console.warn('Could not save column preferences', e);
    }
  }, [visibleColumns]);

  // Click outside to close menus
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (isDraggingMenuRef.current || isResizingDrawerRef.current || isDraggingWsRef.current) return;
      if (addMusicRef.current && !addMusicRef.current.contains(e.target as Node)) {
        setAddMusicMenuOpen(false);
      }
      if (heroMoreRef.current && !heroMoreRef.current.contains(e.target as Node)) {
        setHeroMoreMenuOpen(false);
      }
      if (columnMenuRef.current && !columnMenuRef.current.contains(e.target as Node)) {
        setColumnMenuOpen(false);
      }
      if (!isMenuPinnedRef.current && treeDropdownOpen && libDockSide === 'floating') {
        // The Index is a separate drawer: using it leaves the library window alone
        const isClickInsideLib =
          dropdownContainerRef.current?.contains(e.target as Node) || indexWindowRef.current?.contains(e.target as Node);
        const isClickInsideDock = workspacesDockRef.current?.contains(e.target as Node);
        const isClickInPopup = (e.target as HTMLElement).closest?.(
          '.ctx-menu, .ctx-submenu, .crate-info-popover, .app-dialog-layer, .selection-popup-bar, .rate-mode-popover, .ov, .dlg, .page-modal-layer, .fmsort-overlay-portal'
        );
        if (!isClickInsideLib && !isClickInsideDock && !isClickInPopup) {
          setTreeDropdownOpen(false);
        }
      }
      // The Index is a pinned floating drawer: clicking elsewhere leaves it open
      if (
        workspacePickerRef.current &&
        !workspacePickerRef.current.contains(e.target as Node) &&
        !workspaceAddContainerRef.current?.contains(e.target as Node)
      ) {
        setWorkspacePickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [treeDropdownOpen, libDockSide]);

  const commandPaletteOpenRef = useRef(commandPaletteOpen);
  commandPaletteOpenRef.current = commandPaletteOpen;
  // Keyboard shortcuts for Command Palette, Back navigation, and Workspace Dock
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteInitialMode('library');
        setCommandPaletteOpen(true);
      } else if (!appSettingsRef.current.disableWorkspaces && isTabShortcut(e)) {
        // A window on top (the search window uses ⌘/Ctrl+1–3 for its own tabs) owns these keys: never switch
        // the tab behind it, or whatever it opens next lands in that other tab.
        if (e.defaultPrevented || commandPaletteOpenRef.current) return;
        // Tab shortcuts. Browsers keep ⌘T, ⌘W and Ctrl+Tab for their own tabs, so each also has an Alt (⌥) form.
        const code = e.code;
        const alt = e.altKey && !e.metaKey && !e.ctrlKey;
        const cmd = (e.metaKey || e.ctrlKey) && !e.altKey;
        const cycle = (dir: 1 | -1) => {
          const currentIdx = workspaces.findIndex(w => w.id === activeWorkspaceIdRef.current);
          const nextWs = workspaces[(currentIdx + dir + workspaces.length) % workspaces.length];
          if (nextWs) switchWorkspace(nextWs.id);
        };
        if (code === 'KeyT' && e.shiftKey) {
          e.preventDefault();
          reopenClosedTab();
        } else if (code === 'KeyT') {
          e.preventDefault();
          setRateMenuOpen(false);
          setWorkspacePickerSearch('');
          setWorkspacePickerOpen(prev => !prev);
        } else if (code === 'KeyW') {
          e.preventDefault();
          closeTabs([activeWorkspaceIdRef.current]);
        } else if (code === 'Tab' || ((code === 'PageDown' || code === 'PageUp') && cmd)) {
          e.preventDefault();
          cycle(code === 'PageUp' || (code === 'Tab' && e.shiftKey) ? -1 : 1);
        } else if (alt && (code === 'BracketRight' || code === 'BracketLeft' || code === 'ArrowRight' || code === 'ArrowLeft') && e.shiftKey) {
          e.preventDefault();
          cycle(code === 'BracketRight' || code === 'ArrowRight' ? 1 : -1);
        } else if (/^Digit[1-9]$/.test(code) && !e.shiftKey) {
          // 1–8 pick a tab, 9 the last one, as in a browser
          const n = Number(code.slice(5));
          const target = n === 9 ? workspaces[workspaces.length - 1] : workspaces[n - 1];
          if (target) {
            e.preventDefault();
            switchWorkspace(target.id);
          }
        }
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === '\\' || e.code === 'Backslash')) {
        // Workspace picker toggle; handled here so it also closes the picker while its search box has focus
        e.preventDefault();
        if (appSettingsRef.current.disableWorkspaces) return;
        setRateMenuOpen(false);
        setWorkspacePickerOpen(prev => !prev);
      } else if (e.key === 'Escape') {
        // A confirmation dialog handles its own Escape; leave everything behind it alone.
        if (document.querySelector('.app-dialog')) return;
        // With a window open, Escape closes that window only and keeps the selection.
        const windowWasOpen = isModalWindowOpen();
        if (!isMenuPinnedRef.current && libDockSide === 'floating') {
          setTreeDropdownOpen(false);
        }
        if (indexModeRef.current !== 'collapsed') collapseIndex();
        setWorkspacePickerOpen(false);
        if (!windowWasOpen) {
          setSelectedTrackIds(new Set());
          setSelectedNodeIds(new Set());
          setSelectMultipleMode(false);
          setActiveTrack(null);
        }
        setContextMenu(prev => ({ ...prev, isOpen: false }));
        setImportModalOpen(false);
        setCommandPaletteOpen(false);
        setNewContainerOpen(false);
        setNewTrackOpen(false);
        setMoveTracksOpen(false);
        setNodeEditOpen(false);
        setNodeToEdit(null);
        // The profile editor is the page itself, not a window: Escape leaves it as it is
        setBackupOpen(false);
        setColumnMenuOpen(false);
        setAddMusicMenuOpen(false);
        setHeroMoreMenuOpen(false);
        setRateMenuOpen(false);
        setReviewNodeTarget(null);
        setReviewTrackTarget(null);
      }
      // Back navigation (Backspace / Alt+Left / [) lives in the selection-aware handler below.
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeNodeId, activePath, workspaces, activeWorkspaceId]);


  const handleImportSuggestedProject = async (project: SuggestedProject) => {
    if (!activeNode) return;
    try {
      showToast(`Importing "${project.title}"...`);
      await importUniversalRelease(
        project.source,
        project.id,
        activeNode.id,
        true,
        project.cover_url
      );
      showToast(`Added "${project.title}" to ${activeNode.name}`);
    } catch (err: any) {
      console.error('Failed to import project:', err);
      showToast(err.message || 'Failed to import project');
      throw err;
    }
  };

  const handleSelectDiscoverItem = async (item: DiscoverItem) => {
    setCommandPaletteOpen(false);
    try {
      if (item.kind === 'discover-artist') {
        const details = await fetchDiscoverArtistDetails(item.id);
        if (!details) {
          showToast(`Failed to load details for "${item.name}"`);
          return;
        }
        const node = discoverArtistToNode(details);
        setDiscoverNode(node);
        selectNode(node);
      } else if (item.kind === 'discover-album') {
        const details = await fetchDiscoverAlbumDetails(item.id);
        if (!details) {
          showToast(`Failed to load details for "${item.title}"`);
          return;
        }
        const node = discoverAlbumToNode(details);
        setDiscoverNode(node);
        selectNode(node);
      } else if (item.kind === 'discover-track') {
        if (item.albumId) {
          const details = await fetchDiscoverAlbumDetails(item.albumId);
          if (details) {
            const node = discoverAlbumToNode(details);
            setDiscoverNode(node);
            selectNode(node);
            const foundTrack =
              node.tracks.find(t => t.mb === `deezer-${item.id}` || t.t.toLowerCase() === item.title.toLowerCase()) ||
              node.tracks[0];
            if (foundTrack) {
              setSelectedTrackIds(new Set([foundTrack.id]));
              playerService.playTrack(foundTrack, node.tracks, deezerSession?.arl);
            }
            return;
          }
        }
        // Fallback: single track node
        const trackNode: LibraryNode = {
          id: `discover:track:${item.id}`,
          parent_id: null,
          type: 'Album',
          name: item.album || item.title,
          sort_order: 0,
          cover_url: item.cover,
          children: [],
          tracks: [
            {
              id: -Math.abs(Number(item.id)),
              node_id: `discover:track:${item.id}`,
              t: item.title,
              a: item.artist,
              al: item.album,
              y: item.year || 0,
              f: 'Digital',
              c: '—',
              bc: '—',
              mb: `deezer-${item.id}`,
              isrc: item.isrc || '',
              len: item.duration || 0,
              bpm: 0,
              key: '',
              sort_order: 0,
              cover_url: item.cover,
            },
          ],
        };
        setDiscoverNode(trackNode);
        selectNode(trackNode);
        setSelectedTrackIds(new Set([trackNode.tracks[0].id]));
        playerService.playTrack(trackNode.tracks[0], trackNode.tracks, deezerSession?.arl);
      }
    } catch (err: any) {
      console.warn('Discover item load error:', err);
    }
  };

  const handleSaveDiscoverToLibrary = async (targetNodeArg?: LibraryNode) => {
    const nodeToSave = targetNodeArg || activeNode;
    if (!nodeToSave || !nodeToSave.id.startsWith('discover:')) return;
    setSavingDiscover(true);
    try {
      const targetCrateId = selectedNodeId && selectedNodeId !== nodeToSave.id && !selectedNodeId.startsWith('discover:') ? selectedNodeId : 'root';
      if (nodeToSave.type === 'Album') {
        const albumIdMatch = nodeToSave.id.match(/^discover:album:(\d+)$/);
        if (albumIdMatch) {
          const releaseId = albumIdMatch[1];
          const res = await importUniversalRelease('deezer', releaseId, targetCrateId, true, nodeToSave.cover_url);
          await loadTree(res.destNodeId);
          setActiveNodeId(res.destNodeId);
          showToast(`Saved "${nodeToSave.name}" to your library!`);
          return;
        }
        // Fallback: create node and insert tracks manually
        const newAlbum = await createNode({
          parent_id: targetCrateId !== 'root' ? targetCrateId : null,
          type: 'Album',
          name: nodeToSave.name,
          cover_url: nodeToSave.cover_url || '',
        });
        const addTrack = (t: Track, i: number) =>
          createTrack(newAlbum.id, {
            t: t.t,
            a: t.a,
            al: t.al,
            y: t.y,
            f: t.f,
            c: t.c,
            bc: t.bc,
            mb: t.mb,
            isrc: t.isrc,
            len: t.len,
            sort_order: i,
            cover_url: t.cover_url,
          });
        const toAdd = nodeToSave.tracks || [];
        // On the server the tracks go in together (each has its place); the browser's store adds one at a time
        if (await isLibraryOnServer()) await Promise.all(toAdd.map(addTrack));
        else for (let i = 0; i < toAdd.length; i++) await addTrack(toAdd[i]!, i);
        await loadTree(newAlbum.id);
        setActiveNodeId(newAlbum.id);
        showToast(`Saved "${nodeToSave.name}" to your library!`);
      } else if (nodeToSave.type === 'Artist') {
        const res = await importArtistContainer(nodeToSave.name, targetCrateId, nodeToSave.cover_url);
        await loadTree(res.destNodeId);
        setActiveNodeId(res.destNodeId);
        showToast(`Saved artist "${nodeToSave.name}" to your library!`);
      }
    } catch (err: any) {
      console.warn('Failed to save discover item to library:', err);
      showToast(err?.message || 'Failed to save to library');
    } finally {
      setSavingDiscover(false);
    }
  };

  const handleSyncAlbumTracklist = async (targetAlbumId?: string) => {
    const albumId = targetAlbumId || (activeNode?.type === 'Album' ? activeNode.id : null);
    if (!albumId || albumId.startsWith('discover:')) return;
    setSyncingTracklist(true);
    try {
      const res = await syncAlbumTracklist(albumId);
      showToast(`Synced tracklist: ${res.totalTracks} tracks (${res.addedCount} added, ${res.updatedCount} updated)`);
      await loadTree(albumId);
    } catch (err: any) {
      console.warn('Failed to sync tracklist:', err);
      showToast(err?.message || 'Failed to sync tracklist');
    } finally {
      setSyncingTracklist(false);
    }
  };

  const handleDeduplicateAlbum = async (targetAlbumId?: string) => {
    const albumId = targetAlbumId || (activeNode?.type === 'Album' ? activeNode.id : null);
    if (!albumId || albumId.startsWith('discover:')) return;
    setDeduplicatingAlbumState(true);
    try {
      const res = await deduplicateAlbum(albumId);
      if (res.removedCount > 0) {
        showToast(`Deduplicated: removed ${res.removedCount} duplicate track${res.removedCount === 1 ? '' : 's'}`);
      } else {
        showToast('No duplicate tracks found. Track sequence verified.');
      }
      await loadTree(albumId);
    } catch (err: any) {
      console.warn('Failed to deduplicate album:', err);
      showToast(err?.message || 'Failed to deduplicate album');
    } finally {
      setDeduplicatingAlbumState(false);
    }
  };

  const activeAlbumHasDuplicates = useMemo(() => {
    if (!activeNode || activeNode.type !== 'Album' || activeNode.id.startsWith('discover:')) return false;
    const seenTitles = new Set<string>();
    const seenSortOrders = new Set<number>();
    for (const t of activeFlatTracks) {
      const norm = t.t.toLowerCase()
        .replace(/\s*[\(\[](?:feat\.?|featuring)[^\)\]]*[\)\]]/gi, '')
        .replace(/\s*-\s*(?:feat\.?|featuring).*$/gi, '')
        .replace(/\s*[\(\[](?:(?:\d{4}\s+)?(?:remaster(?:ed)?|digital master|album version|single version|radio edit|edit|mono|stereo|deluxe|bonus|live|expanded)[\s\w\/-]*|(?:\d{4}))[\)\]].*$/i, '')
        .replace(/\s*-\s*(?:(?:\d{4}\s+)?remaster(?:ed)?|digital master|album version|single version|radio edit|edit|mono|stereo).*$/i, '')
        .replace(/[^\w\s]/g, '')
        .trim();
      if (seenTitles.has(norm)) return true;
      seenTitles.add(norm);
      if (t.sort_order !== undefined && t.sort_order > 0) {
        if (seenSortOrders.has(t.sort_order)) return true;
        seenSortOrders.add(t.sort_order);
      }
    }
    return false;
  }, [activeNode, activeFlatTracks]);

  // The hero backdrop for the active Album / Artist: its own cover, else what smart healing found
  useEffect(() => {
    let isCurrent = true;
    if (!activeNode) {
      setHeroBackdrop(null);
      return;
    }

    // Folders never pull ambient backdrop from child album cover art (funky generative backdrop instead)
    if (activeNode.type === 'Folder') {
      setHeroBackdrop(null);
      return;
    }

    if (activeNode.type !== 'Album' && activeNode.type !== 'Artist') {
      setHeroBackdrop(null);
      return;
    }

    // When completion tracking is active for this album, uncompleted albums do not display their ambient backdrop
    const activeArtist = activeNode.tracks?.[0]?.a || (activePath.length > 1 && activePath[activePath.length - 2]?.type === 'Artist' ? activePath[activePath.length - 2].name : '');
    const isActiveAlbumCompleted = isAlbumCompleted(activeArtist, activeNode.name, completedAlbumKeys);
    if (isNodeCompletionEnabled(activeNode.id) && activeNode.type === 'Album' && !isActiveAlbumCompleted) {
      setHeroBackdrop(null);
      return;
    }

    // 1. Initial immediate backdrop from node's cover or track's cover (only for single albums)
    const immediateCover = activeNode.cover_url || (activeNode.type === 'Album' ? activeNode.tracks?.[0]?.cover_url : null) || null;
    setHeroBackdrop(immediateCover);

    // 2. No picture of its own: smart healing finds one (server/heal/kinds/art.ts), shown when it arrives.
    // Pages never look artwork up online themselves, and the library row is left as the user has it.
    let offHealed: (() => void) | null = null;
    const artNeed = immediateCover ? null : nodeArtNeed(activeNode, activeArtist);
    if (artNeed) {
      const need: HealNeed = { kind: 'art', target: artNeed.kind, artist: artNeed.artist, album: artNeed.album };
      const known = healedValue<string>(need);
      if (typeof known === 'string' && known) setHeroBackdrop(known);
      else {
        offHealed = onHealed([healKey(need)], (_key, value) => {
          if (isCurrent && typeof value === 'string' && value) setHeroBackdrop(value);
        });
        reportGap(need);
      }
    }

    return () => {
      isCurrent = false;
      offHealed?.();
    };
  }, [activeNode?.id, activeNode?.name, activeNode?.type, activeNode?.cover_url, isNodeCompletionEnabled, completedAlbumKeys]);

  // Reset artist profile state and profile edit/menu state on container change
  useEffect(() => {
    setArtistProfile(null);
    setLoadingProfile(false);
    // Leaving the page ends editing, unless the page was opened to edit it
    setEditingLocalProfile(pendingProfileEditRef.current && activeNode?.type === 'Profile');
    pendingProfileEditRef.current = false;
    setHeroMoreMenuOpen(false);
    setPageTab('tracks');
  }, [activeNode?.id]);

  // An artist's profile (bio, members, links, …) is part of its Overview tab. It is read from Yama's
  // catalogue (server, local provider mode) once per page, when the Overview tab opens.
  const artistProfileFor = useRef('');
  useEffect(() => {
    if (activeNode?.type !== 'Artist' || pageTab !== 'overview' || !activeNode.name) return;
    if (artistProfileFor.current === activeNode.id) return;
    artistProfileFor.current = activeNode.id;
    const forId = activeNode.id;
    const hasCover = Boolean(activeNode.cover_url);
    setLoadingProfile(true);
    fetchArtistProfile(activeNode.name)
      .then(profile => {
        if (artistProfileFor.current !== forId) return;
        setArtistProfile(profile);
        if (profile?.backdropUrl && !hasCover) setHeroBackdrop(profile.backdropUrl);
      })
      .catch(err => console.warn('Failed to load artist profile:', err))
      .finally(() => {
        if (artistProfileFor.current === forId) setLoadingProfile(false);
      });
  }, [activeNode?.id, activeNode?.type, activeNode?.name, activeNode?.cover_url, pageTab]);
  useEffect(() => {
    artistProfileFor.current = '';
  }, [activeNode?.id]);

  // Context Menu Trigger Handlers
  const handleTrackContextMenu = (e: React.MouseEvent, track: Track) => {
    if (appSettings.disableContextMenu || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();

    const isMulti = selectedTrackIds.has(track.id) && selectedTrackIds.size > 1;
    let activeTrackSelection = selectedTrackIds;
    if (!selectedTrackIds.has(track.id) && !isMulti) {
      activeTrackSelection = new Set([track.id]);
      setSelectedTrackIds(activeTrackSelection);
    }

    const currentSelectedTracks = activeFlatTracks.filter(t => activeTrackSelection.has(t.id));

    setContextMenu({
      isOpen: true,
      x: e.clientX,
      y: e.clientY,
      target: {
        type: 'track',
        track,
        isMulti,
        count: isMulti ? activeTrackSelection.size : 1,
        selectedTracks: currentSelectedTracks.length > 0 ? currentSelectedTracks : [track],
      },
    });
  };

  const handleNodeContextMenu = (e: React.MouseEvent, node: LibraryNode) => {
    if (appSettings.disableContextMenu) return;
    e.preventDefault();
    e.stopPropagation();

    const isMulti = selectedNodeIds.has(node.id) && selectedNodeIds.size > 1;
    let activeSelection = selectedNodeIds;
    if (!selectedNodeIds.has(node.id) && !isMulti) {
      activeSelection = new Set([node.id]);
      setSelectedNodeIds(activeSelection);
    }

    const currentSelectedNodes = Array.from(activeSelection)
      .map(id => findNodeById(tree, id))
      .filter((n): n is LibraryNode => Boolean(n));

    setContextMenu({
      isOpen: true,
      x: e.clientX,
      y: e.clientY,
      target: {
        type: 'node',
        node,
        isMulti,
        count: isMulti ? activeSelection.size : 1,
        selectedNodes: currentSelectedNodes,
      },
    });
  };

  const handleTableContextMenu = (e: React.MouseEvent) => {
    if (appSettings.disableContextMenu || e.shiftKey) return;
    if ((e.target as HTMLElement).closest('.t') || (e.target as HTMLElement).closest('.folder-item-hero-row') || (e.target as HTMLElement).closest('.h')) return;
    e.preventDefault();

    setContextMenu({
      isOpen: true,
      x: e.clientX,
      y: e.clientY,
      target: {
        type: 'table',
        activeNode,
      },
    });
  };

  const handleSidebarContextMenu = (e: React.MouseEvent) => {
    if (appSettings.disableContextMenu || e.shiftKey) return;
    if ((e.target as HTMLElement).closest('.n')) return;
    e.preventDefault();

    setContextMenu({
      isOpen: true,
      x: e.clientX,
      y: e.clientY,
      target: {
        type: 'sidebar',
      },
    });
  };

  const handleResolveIsrcAction = async (track: Track) => {
    if (isRecentlyPlayedNodeId(track.node_id) || isRecentlyPlayedNodeId(activeNode?.id)) {
      showToast('Cannot modify metadata in Recently Played (read-only)');
      return;
    }
    showToast(`Searching ISRC for "${track.t}"...`);
    try {
      const res = await enrichTrackIsrc(track.id);
      if (res.updated) {
        showToast(`ISRC resolved: ${res.isrc}`);
        await loadTree(activeNodeId || undefined);
      } else {
        showToast('No ISRC found in digital music catalog');
      }
    } catch {
      showToast('Failed to resolve ISRC');
    }
  };

  const handleBatchResolveIsrcAction = async () => {
    if (isRecentlyPlayedNodeId(activeNode?.id)) {
      showToast('Cannot modify metadata in Recently Played (read-only)');
      return;
    }
    const ids = Array.from(selectedTrackIds);
    if (ids.length === 0) return;
    showToast(`Resolving ISRCs for ${ids.length} tracks...`);
    try {
      const res = await enrichAllIsrcs(ids);
      showToast(`Resolved ${res.updatedCount} ISRCs`);
      await loadTree(activeNodeId || undefined);
    } catch {
      showToast('Failed to batch resolve ISRCs');
    }
  };

  const handleDeleteTrackAction = async (track: Track) => {
    if (isRecentlyPlayedNodeId(track.node_id) || isRecentlyPlayedNodeId(activeNode?.id)) {
      showToast('Cannot delete tracks from Recently Played (read-only)');
      return;
    }
    if (!(await confirmDialog({ title: `Delete "${track.t}"?`, message: 'This track will be removed from your library.', confirmLabel: 'Delete track', danger: true }))) return;
    try {
      await deleteTrack(track.id);
      showToast(`Deleted "${track.t}"`);
      await loadTree(activeNodeId || undefined);
    } catch {
      showToast('Failed to delete track');
    }
  };

  const handleBatchDeleteTracksAction = async () => {
    if (isRecentlyPlayedNodeId(activeNode?.id)) {
      showToast('Cannot delete tracks from Recently Played (read-only)');
      return;
    }
    const ids = Array.from(selectedTrackIds);
    if (ids.length === 0) return;
    if (!(await confirmDialog({ title: `Delete ${ids.length} selected tracks?`, message: 'They will be removed from your library.', confirmLabel: 'Delete tracks', danger: true }))) return;
    try {
      await deleteTracksBatch(ids);
      setSelectedTrackIds(new Set());
      showToast(`Deleted ${ids.length} tracks`);
      await loadTree(activeNodeId || undefined);
    } catch {
      showToast('Failed to delete tracks');
    }
  };

  const handleDeleteNodeAction = async (node: LibraryNode) => {
    if (node.id === SYSTEM_FOLDER_ID) {
      showToast('The System folder is permanent and cannot be deleted');
      return;
    }
    if (isRecentlyPlayedNodeId(node.id)) {
      showToast('Recently Played is a system folder and cannot be deleted');
      return;
    }
    if (!(await confirmDialog({ title: `Delete "${node.name}"?`, message: 'Everything inside it will be deleted too.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await deleteNode(node.id);
      showToast(`Deleted "${node.name}"`);
      await loadTree();
    } catch {
      showToast('Failed to delete container');
    }
  };

  const handleBatchDeleteNodesAction = async (nodesToDelete: LibraryNode[]) => {
    const validNodes = nodesToDelete.filter(n => !isRecentlyPlayedNodeId(n.id) && n.id !== SYSTEM_FOLDER_ID);
    if (validNodes.length === 0) {
      showToast('System folders cannot be deleted');
      return;
    }
    if (!(await confirmDialog({ title: `Delete ${validNodes.length} selected containers?`, message: 'Everything inside them will be deleted too.', confirmLabel: 'Delete containers', danger: true }))) return;
    try {
      await Promise.all(validNodes.map(n => deleteNode(n.id)));
      showToast(`Deleted ${validNodes.length} containers`);
      setSelectedNodeIds(new Set());
      await loadTree();
    } catch {
      showToast('Failed to delete containers');
    }
  };

  const handleImportArtistDiscographyAction = async (targetNodes: LibraryNode[]) => {
    const artists = targetNodes.filter(n => n.type === 'Artist');
    if (artists.length === 0) return;

    if (artists.length === 1) {
      showToast(`Importing complete discography for "${artists[0].name}"...`);
    } else {
      showToast(`Importing complete discographies for ${artists.length} artists...`);
    }

    try {
      const res = await importArtistDiscography({
        artistNodeIds: artists.map(a => a.id),
      });

      if (res.importedAlbums > 0) {
        showToast(`Imported ${res.importedAlbums} albums & ${res.importedTracks} tracks for ${artists.length === 1 ? `"${artists[0].name}"` : `${res.artistsProcessed} artists`}!`);
      } else {
        showToast(`Discography up-to-date. No new releases found.`);
      }

      // Auto-expand the artist nodes so user immediately sees the new subfolders!
      setOpenNodes(prev => {
        const next = { ...prev };
        artists.forEach(a => {
          next[a.id] = true;
        });
        return next;
      });

      await loadTree(activeNodeId || undefined);
    } catch (err: any) {
      showToast(err?.message || 'Failed to import discography');
    }
  };

  const handleRefreshArtworkAction = async (node: LibraryNode) => {
    if (node.type === 'Folder') return;
    showToast(`Searching Discogs for ${node.name}...`);
    try {
      const art = await fetchDiscogsArtwork(node.name, node.type === 'Artist' ? 'artist' : 'release');
      if (art && art.cover_image) {
        await updateNode(node.id, { cover_url: art.cover_image });
        showToast(`Discogs artwork updated!`);
        await loadTree(activeNodeId || undefined);
      } else {
        showToast('No artwork found on Discogs');
      }
    } catch {
      showToast('Failed to refresh artwork');
    }
  };

  const handleBatchRefreshArtworkAction = async (nodes: LibraryNode[]) => {
    if (nodes.length === 0) return;
    showToast(`Searching Discogs artwork for ${nodes.length} containers...`);
    let updated = 0;
    for (const node of nodes) {
      if (node.type === 'Folder') continue; // folders keep their generated thumbnail
      try {
        const art = await fetchDiscogsArtwork(node.name, node.type === 'Artist' ? 'artist' : 'release');
        if (art && art.cover_image) {
          await updateNode(node.id, { cover_url: art.cover_image });
          updated++;
        }
      } catch {
        // Continue with others
      }
    }
    showToast(`Updated artwork for ${updated} / ${nodes.length} containers`);
    await loadTree(activeNodeId || undefined);
  };

  const handleResolveNodeIsrcsAction = async (node: LibraryNode) => {
    const trs = flattenTracks(node);
    const missing = trs.filter(t => !t.isrc || t.isrc === '—').map(t => t.id);
    if (missing.length === 0) {
      showToast('All tracks already have ISRCs');
      return;
    }
    showToast(`Resolving ${missing.length} missing ISRCs...`);
    try {
      const res = await enrichAllIsrcs(missing);
      showToast(`Resolved ${res.updatedCount} ISRCs`);
      await loadTree(activeNodeId || undefined);
    } catch {
      showToast('Failed to resolve ISRCs');
    }
  };

  const handleBatchResolveNodeIsrcsAction = async (nodes: LibraryNode[]) => {
    if (nodes.length === 0) return;
    const allTracks = nodes.flatMap(n => flattenTracks(n));
    const missing = allTracks.filter(t => !t.isrc || t.isrc === '—').map(t => t.id);
    if (missing.length === 0) {
      showToast(`All tracks in the ${nodes.length} selected containers already have ISRCs`);
      return;
    }
    showToast(`Resolving ${missing.length} missing ISRCs across ${nodes.length} containers...`);
    try {
      const res = await enrichAllIsrcs(missing);
      showToast(`Resolved ${res.updatedCount} ISRCs`);
      await loadTree(activeNodeId || undefined);
    } catch {
      showToast('Failed to resolve ISRCs');
    }
  };

  // Settings & Status Tracking Handlers
  const handleToggleStatus = async (enabled: boolean) => {
    setStatusEnabled(enabled);
    try {
      localStorage.setItem('fmsort_status_enabled', String(enabled));
    } catch {}
    try {
      await saveSettings({ statusEnabled: enabled });
      showToast(enabled ? 'Album Completion Status enabled' : 'Album Completion Status disabled');
    } catch (e) {
      console.error(e);
    }
  };

  const handleResetCompleted = async () => {
    setCompletedAlbumKeys(new Set());
    try {
      localStorage.removeItem('fmsort_completed_album_keys');
    } catch {}
    try {
      await saveSettings({ completedAlbumKeys: [] });
      showToast('Cleared all completed albums');
    } catch (e) {
      console.error(e);
    }
  };

  const handleToggleAlbumCompleted = async (artistName?: string, albumName?: string, targetCompleted?: boolean) => {
    if (!albumName) return;
    const keys = getAlbumKeys(artistName, albumName);
    if (keys.length === 0) return;

    const currentCompleted = isAlbumCompleted(artistName, albumName, completedAlbumKeys);
    const newCompleted = targetCompleted !== undefined ? targetCompleted : !currentCompleted;

    const nextSet = new Set(completedAlbumKeys);
    keys.forEach(k => {
      if (newCompleted) nextSet.add(k);
      else nextSet.delete(k);
    });
    setCompletedAlbumKeys(nextSet);
    try {
      localStorage.setItem('fmsort_completed_album_keys', JSON.stringify(Array.from(nextSet)));
    } catch {}

    try {
      const res = await toggleAlbumsCompleted(keys, newCompleted);
      if (res.completedAlbumKeys) {
        setCompletedAlbumKeys(new Set(res.completedAlbumKeys));
      }
      showToast(newCompleted ? `Marked "${albumName}" as completed` : `Marked "${albumName}" as incomplete`);
    } catch (err) {
      console.error('Failed to update album status:', err);
    }
  };

  const handleBatchToggleAlbumsCompleted = async (albums: { artist?: string; album: string }[], completed: boolean) => {
    const allKeys: string[] = [];
    albums.forEach(a => {
      getAlbumKeys(a.artist, a.album).forEach(k => allKeys.push(k));
    });
    if (allKeys.length === 0) return;

    const nextSet = new Set(completedAlbumKeys);
    allKeys.forEach(k => {
      if (completed) nextSet.add(k);
      else nextSet.delete(k);
    });
    setCompletedAlbumKeys(nextSet);
    try {
      localStorage.setItem('fmsort_completed_album_keys', JSON.stringify(Array.from(nextSet)));
    } catch {}

    try {
      const res = await toggleAlbumsCompleted(allKeys, completed);
      if (res.completedAlbumKeys) {
        setCompletedAlbumKeys(new Set(res.completedAlbumKeys));
      }
      showToast(completed ? `Marked ${albums.length} album(s) as completed` : `Marked ${albums.length} album(s) as incomplete`);
    } catch (err) {
      console.error('Failed to batch update album status:', err);
    }
  };

  const toggleNodeExpansion = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenNodes(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const isSectionCollapsed = (child: LibraryNode, depth: number): boolean => {
    if (child.id in collapsedSections) {
      return collapsedSections[child.id];
    }
    // Sub-containers (artists, albums, subfolders) are collapsed by default so folder and artist pages stay clean and organized
    return true;
  };

  const toggleSectionCollapse = (id: string, currentlyCollapsed: boolean) => {
    const nextCollapsed = !currentlyCollapsed;
    setCollapsedSections(prev => ({ ...prev, [id]: nextCollapsed }));

    // When uncollapsing an unindexed discover album that has no tracks loaded yet, fetch them immediately!
    if (!nextCollapsed && id.startsWith('discover:album:')) {
      const existingChild = discoverNode?.children?.find(c => c.id === id);
      // On a Discover artist page the background loader is already fetching every release
      const loaderOwnsIt = discoverNode?.type === 'Artist' && activeNode?.id === discoverNode.id;
      if (!loaderOwnsIt && (!existingChild || !existingChild.tracks || existingChild.tracks.length === 0)) {
        setLoadingAlbumIds(prev => new Set(prev).add(id));
        const albumId = id.replace('discover:album:', '');
        fetchDiscoverAlbumDetails(albumId)
          .then(details => {
            if (details) {
              const loadedNode = discoverAlbumToNode(details);
              setDiscoverNode(prev => {
                if (!prev) return prev;
                return {
                  ...prev,
                  children: (prev.children || []).map(c =>
                    c.id === id
                      ? {
                          ...c,
                          tracks: loadedNode.tracks,
                          cover_url: loadedNode.cover_url || c.cover_url,
                        }
                      : c
                  ),
                };
              });
            }
          })
          .catch(err => {
            console.warn('[toggleSectionCollapse discover album error]', err);
          })
          .finally(() => {
            setLoadingAlbumIds(prev => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          });
      }
    }
  };

  const toggleTrackSelect = (id: number) => {
    setSelectedTrackIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllCurrent = () => {
    if (selectedTrackIds.size === activeFlatTracks.length && activeFlatTracks.length > 0) {
      setSelectedTrackIds(new Set());
    } else {
      setSelectedTrackIds(new Set(activeFlatTracks.map(t => t.id)));
    }
  };

  const handleSort = (key: ColumnKey) => {
    setSortConfig(prev => {
      if (!prev || prev.key !== key) {
        return { key, direction: 'asc' };
      }
      if (prev.direction === 'asc') {
        return { key, direction: 'desc' };
      }
      return null;
    });
  };

  // Copy & Paste Handlers for Tracks & Containers
  const copyToOsClipboard = (text: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).catch(() => {});
      }
    } catch {}
  };

  const copySelectedItems = (
    operation: 'copy' | 'cut' = 'copy',
    specificTracks?: Track[],
    specificNode?: LibraryNode,
    specificNodes?: LibraryNode[]
  ) => {
    // Prevent cutting items from Recently Played system crate
    if (operation === 'cut') {
      if (
        isRecentlyPlayedNodeId(activeNode?.id) ||
        isRecentlyPlayedNodeId(specificNode?.id) ||
        specificNodes?.some(n => isRecentlyPlayedNodeId(n.id)) ||
        specificTracks?.some(t => isRecentlyPlayedNodeId(t.node_id)) ||
        Array.from(selectedNodeIds).some(id => isRecentlyPlayedNodeId(id))
      ) {
        showToast('Recently Played folder is read-only (cannot cut)');
        return;
      }
    }

    // 1. Specific nodes provided (e.g. from multi-node context menu)
    if (specificNodes && specificNodes.length > 0) {
      const nodeIds = specificNodes.map(n => n.id);
      const label = specificNodes.length === 1 ? `"${specificNodes[0].name}"` : `${specificNodes.length} containers`;
      const newClip: ClipboardState = {
        operation,
        type: 'nodes',
        nodeIds,
        count: specificNodes.length,
        label,
      };
      setClipboard(newClip);
      copyToOsClipboard(specificNodes.map(n => n.name).join('\n'));
      showToast(`${operation === 'cut' ? 'Cut' : 'Copied'} ${label}`);
      return;
    }

    // 2. Specific single node provided (e.g. from context menu)
    if (specificNode) {
      const newClip: ClipboardState = {
        operation,
        type: 'nodes',
        nodeIds: [specificNode.id],
        count: 1,
        label: `"${specificNode.name}"`,
      };
      setClipboard(newClip);
      copyToOsClipboard(specificNode.name);
      showToast(`${operation === 'cut' ? 'Cut' : 'Copied'} "${specificNode.name}"`);
      return;
    }

    // 3. Specific tracks provided (e.g. from context menu)
    if (specificTracks && specificTracks.length > 0) {
      const trackIds = specificTracks.map(t => t.id);
      const label = specificTracks.length === 1 ? `"${specificTracks[0].t}"` : `${specificTracks.length} tracks`;
      const newClip: ClipboardState = {
        operation,
        type: 'tracks',
        trackIds,
        count: specificTracks.length,
        label,
      };
      setClipboard(newClip);
      copyToOsClipboard(specificTracks.map(t => `${t.a} - ${t.t}`).join('\n'));
      showToast(`${operation === 'cut' ? 'Cut' : 'Copied'} ${label}`);
      return;
    }

    // 4. Selection of tracks
    if (selectedTrackIds.size > 0) {
      const trackIds = Array.from(selectedTrackIds);
      const tracks = allLibraryTracks.filter(t => selectedTrackIds.has(t.id));
      const label = trackIds.length === 1
        ? `"${tracks[0]?.t || 'Track'}"`
        : `${trackIds.length} tracks`;
      const newClip: ClipboardState = {
        operation,
        type: 'tracks',
        trackIds,
        count: trackIds.length,
        label,
      };
      setClipboard(newClip);
      copyToOsClipboard(tracks.map(t => `${t.a} - ${t.t}`).join('\n'));
      showToast(`${operation === 'cut' ? 'Cut' : 'Copied'} ${label}`);
      return;
    }

    // 5. Selection of nodes
    if (selectedNodeIds.size > 0) {
      const nodeIds = Array.from(selectedNodeIds);
      const nodes = nodeIds.map(id => findNodeById(tree, id)).filter(Boolean) as LibraryNode[];
      const label = nodeIds.length === 1
        ? `"${nodes[0]?.name || 'Container'}"`
        : `${nodeIds.length} containers`;
      const newClip: ClipboardState = {
        operation,
        type: 'nodes',
        nodeIds,
        count: nodeIds.length,
        label,
      };
      setClipboard(newClip);
      copyToOsClipboard(nodes.map(n => n.name).join('\n'));
      showToast(`${operation === 'cut' ? 'Cut' : 'Copied'} ${label}`);
      return;
    }

    // 6. Active focused track
    if (activeTrack) {
      const newClip: ClipboardState = {
        operation,
        type: 'tracks',
        trackIds: [activeTrack.id],
        count: 1,
        label: `"${activeTrack.t}"`,
      };
      setClipboard(newClip);
      copyToOsClipboard(`${activeTrack.a} - ${activeTrack.t}`);
      showToast(`${operation === 'cut' ? 'Cut' : 'Copied'} "${activeTrack.t}"`);
      return;
    }

    // 7. Active node
    if (activeNode) {
      const newClip: ClipboardState = {
        operation,
        type: 'nodes',
        nodeIds: [activeNode.id],
        count: 1,
        label: `"${activeNode.name}"`,
      };
      setClipboard(newClip);
      copyToOsClipboard(activeNode.name);
      showToast(`${operation === 'cut' ? 'Cut' : 'Copied'} "${activeNode.name}"`);
      return;
    }

    showToast('Nothing selected to copy');
  };

  const pasteClipboard = async (targetNodeId?: string) => {
    if (!clipboard) {
      showToast('Clipboard is empty');
      return;
    }

    // Target node resolution:
    // 1. Explicit targetNodeId provided (e.g. from context menu)
    // 2. Currently selected container (selectedNode)
    // 3. Container of currently selected track (firstSelectedTrack?.node_id)
    // 4. Active container (activeNode)
    const targetNode =
      (targetNodeId && findNodeById(tree, targetNodeId)) ||
      (selectedNode) ||
      (firstSelectedTrack?.node_id && findNodeById(tree, firstSelectedTrack.node_id)) ||
      activeNode ||
      (tree.length > 0 ? tree[0] : null);

    if (!targetNode) {
      showToast('No folder open to paste into');
      return;
    }

    if (isRecentlyPlayedNodeId(targetNode.id)) {
      showToast('Cannot paste into Recently Played folder (read-only)');
      return;
    }

    // Cyclical prevention for containers
    if (clipboard.type === 'nodes' && clipboard.nodeIds) {
      const isSelfOrDescendant = clipboard.nodeIds.some(
        id => id === targetNode.id || isDescendant(tree, id, targetNode.id)
      );
      if (isSelfOrDescendant) {
        showToast('Cannot paste a container into itself or its own subfolder');
        return;
      }
    }

    try {
      const res = await pasteItems({
        targetNodeId: targetNode.id,
        trackIds: clipboard.trackIds,
        nodeIds: clipboard.nodeIds,
        operation: clipboard.operation,
      });

      const isCut = clipboard.operation === 'cut';
      const actionWord = isCut ? 'Moved' : 'Pasted';
      showToast(`${actionWord} ${clipboard.label} into "${targetNode.name}"`);

      // Uncollapse the target container so the pasted items are immediately visible in the list UI
      setCollapsedSections(prev => ({ ...prev, [targetNode.id]: false }));

      if (isCut) {
        setClipboard(null);
      }

      // Highlight/select newly pasted items in the list UI
      if (res.newTrackIds && res.newTrackIds.length > 0) {
        setSelectedTrackIds(new Set(res.newTrackIds));
        setSelectedNodeIds(new Set());
      } else if (res.newNodeIds && res.newNodeIds.length > 0) {
        setSelectedNodeIds(new Set(res.newNodeIds));
        setSelectedTrackIds(new Set());
      }

      // Reload tree keeping the user on their active view
      await loadTree(activeNodeId || targetNode.id);
    } catch (err: any) {
      showToast(err?.message || 'Failed to paste items');
    }
  };

  // Universal Drag & Drop Handlers (Tracks & Containers)
  const clearDragState = () => {
    if (dragHoverTimeoutRef.current) {
      clearTimeout(dragHoverTimeoutRef.current);
      dragHoverTimeoutRef.current = null;
    }
    isSwitchingWorkspaceDragRef.current = false;
    draggedTracksRef.current = [];
    draggedNodesRef.current = [];
    setDraggingTrackIds([]);
    setDraggingNodeId(null);
    setDraggingNodeIds([]);
    setDropTargetNodeId(null);
    setIsWorkspaceDropTarget(null);
  };

  const getDraggedTrackIds = (e?: React.DragEvent): number[] => {
    if (draggedTracksRef.current.length > 0) return draggedTracksRef.current;
    if (draggingTrackIds.length > 0) return draggingTrackIds;
    if (e && e.dataTransfer) {
      try {
        const raw = e.dataTransfer.getData('text/fmsort-tracks');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch {}
    }
    return [];
  };

  const getDraggedNodeIds = (e?: React.DragEvent): string[] => {
    if (draggedNodesRef.current.length > 0) return draggedNodesRef.current;
    if (draggingNodeIds.length > 0) return draggingNodeIds;
    if (draggingNodeId) return [draggingNodeId];
    if (e && e.dataTransfer) {
      try {
        const raw = e.dataTransfer.getData('text/fmsort-nodes');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
        const single = e.dataTransfer.getData('text/fmsort-node');
        if (single) return [single];
      } catch {}
    }
    return [];
  };

  const handleTrackDragStart = (e: React.DragEvent, track: Track) => {
    e.stopPropagation();
    const ids = selectedTrackIds.has(track.id) ? Array.from(selectedTrackIds) : [track.id];
    setDraggingTrackIds(ids);
    draggedTracksRef.current = ids;
    setDraggingNodeId(null);
    setDraggingNodeIds([]);
    draggedNodesRef.current = [];
    e.dataTransfer.setData('text/fmsort-type', 'tracks');
    e.dataTransfer.setData('text/fmsort-tracks', JSON.stringify(ids));
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleNodeDragStart = (e: React.DragEvent, node: LibraryNode) => {
    e.stopPropagation();
    const ids = selectedNodeIds.has(node.id) ? Array.from(selectedNodeIds) : [node.id];
    if (!selectedNodeIds.has(node.id)) {
      setSelectedNodeIds(new Set([node.id]));
    }
    setDraggingNodeIds(ids);
    setDraggingNodeId(node.id);
    draggedNodesRef.current = ids;
    setDraggingTrackIds([]);
    draggedTracksRef.current = [];
    e.dataTransfer.setData('text/fmsort-type', 'node');
    e.dataTransfer.setData('text/fmsort-nodes', JSON.stringify(ids));
    e.dataTransfer.setData('text/fmsort-node', node.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragEnd = () => {
    if (isSwitchingWorkspaceDragRef.current) {
      // Ignore synthetic dragend fired when workspace unmounts old table rows
      return;
    }
    clearDragState();
  };

  // Import handler for music search panel drag & drop items
  const handleSearchItemDrop = async (e: React.DragEvent, targetNode: LibraryNode): Promise<boolean> => {
    if (!targetNode || targetNode.id.startsWith('discover:') || isRecentlyPlayedNodeId(targetNode.id)) {
      if (isRecentlyPlayedNodeId(targetNode?.id)) {
        showToast('Recently Played folder is read-only');
      }
      return false;
    }
    try {
      const searchTrackRaw = e.dataTransfer.getData('text/fmsort-search-track');
      if (searchTrackRaw && isRootDestination(targetNode.id)) {
        // A track always goes into a crate, never the library root
        showToast('Drop tracks onto a crate');
        clearDragState();
        return true;
      }
      if (searchTrackRaw) {
        const data = JSON.parse(searchTrackRaw);
        const res = await importSingleTrack({
          trackId: data.trackId,
          title: data.title,
          artist: data.artist,
          album: data.album,
          duration: data.duration,
          coverUrl: data.coverUrl,
          isrc: data.isrc,
          targetNodeId: targetNode.id,
          createAlbumContainer: false,
        });
        showToast(`Imported "${data.title}" into "${targetNode.name}"`);
        clearDragState();
        await loadTree(targetNode.id);
        return true;
      }

      const searchAlbumRaw = e.dataTransfer.getData('text/fmsort-search-album');
      if (searchAlbumRaw) {
        const data = JSON.parse(searchAlbumRaw);
        const { destNodeId } = await importUniversalRelease(data.source, data.id, targetNode.id, true, data.thumb || undefined);
        showToast(`Imported album "${data.title}" into "${targetNode.name}"`);
        clearDragState();
        await loadTree(destNodeId || targetNode.id);
        return true;
      }

      const searchArtistRaw = e.dataTransfer.getData('text/fmsort-search-artist');
      if (searchArtistRaw) {
        const data = JSON.parse(searchArtistRaw);
        const { destNodeId } = await importArtistContainer(data.name, targetNode.id, data.thumb);
        showToast(`Imported artist "${data.name}" into "${targetNode.name}"`);
        clearDragState();
        await loadTree(destNodeId || targetNode.id);
        return true;
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to import dropped search item');
      clearDragState();
      return true;
    }
    return false;
  };

  const handleNodeDragOver = (e: React.DragEvent, targetNode: LibraryNode) => {
    if (targetNode.id.startsWith('discover:')) {
      return;
    }
    const isSelfOrDescendant = draggingNodeIds.some(
      id => id === targetNode.id || isDescendant(tree, id, targetNode.id)
    ) || (draggedNodesRef.current.some(
      id => id === targetNode.id || isDescendant(tree, id, targetNode.id)
    ));
    if (isSelfOrDescendant) {
      return;
    }
    const isSearch = e.dataTransfer.types.includes('text/fmsort-search-track') ||
      e.dataTransfer.types.includes('text/fmsort-search-album') ||
      e.dataTransfer.types.includes('text/fmsort-search-artist');
    const hasTracks = draggingTrackIds.length > 0 || draggedTracksRef.current.length > 0 || e.dataTransfer.types.includes('text/fmsort-tracks');
    const hasNodes = draggingNodeIds.length > 0 || draggingNodeId || draggedNodesRef.current.length > 0 || e.dataTransfer.types.includes('text/fmsort-nodes');
    if (hasTracks || hasNodes || isSearch) {
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      setDropTargetNodeId(targetNode.id);
    }
  };

  const handleNodeDragLeave = (e: React.DragEvent, targetNode: LibraryNode) => {
    e.preventDefault();
    e.stopPropagation();
    const currentTarget = e.currentTarget as HTMLElement;
    const related = e.relatedTarget as Node | null;
    if (related && currentTarget.contains(related)) {
      return;
    }
    if (dropTargetNodeId === targetNode.id) {
      setDropTargetNodeId(null);
    }
  };

  const handleNodeDrop = async (e: React.DragEvent, targetNode: LibraryNode) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetNodeId(null);

    if (targetNode.id.startsWith('discover:') || isSystemNode(targetNode.id)) {
      if (isRecentlyPlayedNodeId(targetNode.id)) {
        showToast('Recently Played folder is read-only');
      }
      clearDragState();
      return;
    }

    // 0. Dropped item from music search panel
    if (await handleSearchItemDrop(e, targetNode)) {
      return;
    }

    const trackIds = getDraggedTrackIds(e);
    const nodeIds = getDraggedNodeIds(e);

    // 1. Moving tracks into this container
    if (trackIds.length > 0) {
      if (isRecentlyPlayedNodeId(activeNode?.id)) {
        showToast('Cannot move tracks out of Recently Played folder (read-only)');
        clearDragState();
        return;
      }
      try {
        await moveTracksBatch(trackIds, targetNode.id);
        showToast(`Moved ${trackIds.length} track${trackIds.length > 1 ? 's' : ''} into "${targetNode.name}"`);
        clearDragState();
        setSelectedTrackIds(new Set());
        await loadTree(activeNode?.id);
      } catch (err: any) {
        showToast(err?.message || 'Failed to move tracks');
        clearDragState();
      }
      return;
    }

    // 2. Moving / Sorting containers (Folder, Album, Artist, etc.)
    if (nodeIds.length > 0) {
      if (nodeIds.some(id => isSystemNode(id))) {
        showToast('System items cannot be moved');
        clearDragState();
        return;
      }
      const validIds = nodeIds.filter(
        id => id !== targetNode.id && !isDescendant(tree, id, targetNode.id)
      );
      if (validIds.length === 0) {
        showToast('Cannot move a container into its own subfolder');
        clearDragState();
        return;
      }

      // 2A. Pinned Crates Reordering: If both source and target are pinned, reorder in pinned list
      if (validIds.length === 1 && pinnedCrateIds.includes(validIds[0]) && pinnedCrateIds.includes(targetNode.id)) {
        const sourceId = validIds[0];
        const sourcePinnedIdx = savedPinIds.indexOf(sourceId);
        const targetPinnedIdx = savedPinIds.indexOf(targetNode.id);
        if (sourcePinnedIdx !== -1 && targetPinnedIdx !== -1 && sourcePinnedIdx !== targetPinnedIdx) {
          const newPinned = [...savedPinIds];
          const [removed] = newPinned.splice(sourcePinnedIdx, 1);
          newPinned.splice(targetPinnedIdx, 0, removed);
          setSavedPinIds(newPinned);
          try {
            localStorage.setItem('fmsort_pinned_crates', JSON.stringify(newPinned));
          } catch {}
          const sourceNode = findNodeById(tree, sourceId);
          showToast(`Reordered "${sourceNode?.name || 'crate'}"`);
          clearDragState();
          setSelectedNodeIds(new Set());
          return;
        }
      }

      // 2B. Sibling Crates Reordering (Library Drawer only): same parent means sort, not move.
      // In the main table a drop onto a crate always moves into it, like a file manager.
      const droppedInDrawer = Boolean((e.currentTarget as HTMLElement | null)?.closest?.('.drawer-tree-list'));
      if (validIds.length === 1 && !e.altKey && droppedInDrawer) {
        const sourceId = validIds[0];
        const sourceNode = findNodeById(tree, sourceId);
        if (sourceNode && (sourceNode.parent_id || null) === (targetNode.parent_id || null)) {
          const parent = targetNode.parent_id ? findNodeById(tree, targetNode.parent_id) : null;
          const siblings = parent ? (parent.children || []) : tree;
          const sourceIdx = siblings.findIndex(s => s.id === sourceNode.id);
          const targetIdx = siblings.findIndex(s => s.id === targetNode.id);

          if (sourceIdx !== -1 && targetIdx !== -1 && sourceIdx !== targetIdx) {
            const reordered = [...siblings];
            const [removed] = reordered.splice(sourceIdx, 1);
            reordered.splice(targetIdx, 0, removed);

            try {
              await Promise.all(
                reordered.map((node, newOrder) => updateNode(node.id, { sort_order: newOrder }))
              );
              await loadTree(activeNodeId);
              showToast(`Reordered "${sourceNode.name}"`);
              clearDragState();
              setSelectedNodeIds(new Set());
              return;
            } catch (err: any) {
              console.warn('Failed to reorder siblings:', err);
            }
          }
        }
      }

      // 2C. Moving into target container (different parent or holding Alt)
      try {
        await Promise.all(validIds.map(id => updateNode(id, { parent_id: targetNode.id })));
        const label = validIds.length === 1
          ? `"${findNodeById(tree, validIds[0])?.name || 'Container'}"`
          : `${validIds.length} containers`;
        showToast(`Moved ${label} into "${targetNode.name}"`);
        clearDragState();
        setSelectedNodeIds(new Set());
        await loadTree(activeNode?.id);
      } catch (err: any) {
        showToast(err?.message || 'Failed to move container');
        clearDragState();
      }
      return;
    }

    clearDragState();
  };

  const handleEmptySpaceDragOver = (e: React.DragEvent) => {
    if (activeNode?.id.startsWith('discover:')) {
      return;
    }
    const isSearch = e.dataTransfer.types.includes('text/fmsort-search-track') ||
      e.dataTransfer.types.includes('text/fmsort-search-album') ||
      e.dataTransfer.types.includes('text/fmsort-search-artist');
    const hasTracks = draggingTrackIds.length > 0 || draggedTracksRef.current.length > 0 || e.dataTransfer.types.includes('text/fmsort-tracks');
    const hasNodes = draggingNodeIds.length > 0 || draggingNodeId || draggedNodesRef.current.length > 0 || e.dataTransfer.types.includes('text/fmsort-nodes');
    if (hasTracks || hasNodes || isSearch) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (dropTargetNodeId !== 'empty-space') {
        setDropTargetNodeId('empty-space');
      }
    }
  };

  const handleEmptySpaceDragLeave = (e: React.DragEvent) => {
    const currentTarget = e.currentTarget as HTMLElement;
    const related = e.relatedTarget as Node | null;
    if (!related || !currentTarget.contains(related)) {
      if (dropTargetNodeId === 'empty-space') {
        setDropTargetNodeId(null);
      }
    }
  };

  const handleEmptySpaceDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetNodeId(null);

    const targetNode = activeNode || (tree.length > 0 ? tree[0] : null);
    if (!targetNode || targetNode.id.startsWith('discover:') || isRecentlyPlayedNodeId(targetNode.id)) {
      if (isRecentlyPlayedNodeId(targetNode?.id)) {
        showToast('Recently Played folder is read-only');
      } else if (!targetNode) {
        showToast('No active folder open to drop into');
      }
      clearDragState();
      return;
    }

    const isProfileRootDrop = isProfileNode(targetNode.id);

    // 0. Dropped item from music search panel (on profile root, import to library root)
    if (isProfileRootDrop) {
      const rootProxyNode: LibraryNode = { ...targetNode, id: 'root', name: 'Library Root' };
      if (await handleSearchItemDrop(e, rootProxyNode)) {
        await loadTree(LOCAL_PROFILE_NODE_ID);
        return;
      }
    } else if (await handleSearchItemDrop(e, targetNode)) {
      return;
    }

    const trackIds = getDraggedTrackIds(e);
    const nodeIds = getDraggedNodeIds(e);

    // 1. Moving tracks into active folder (loose / uncategorized inside active folder)
    if (trackIds.length > 0) {
      if (isProfileRootDrop) {
        showToast('Drop tracks onto a crate row');
        clearDragState();
        return;
      }
      try {
        // Exclude tracks that already belong directly to targetNode
        const alreadyInTarget = allLibraryTracks.filter(
          t => trackIds.includes(t.id) && t.node_id === targetNode.id
        );
        const idsToMove = trackIds.filter(
          id => !alreadyInTarget.some(t => t.id === id)
        );

        if (idsToMove.length === 0) {
          showToast(`Track${trackIds.length > 1 ? 's are' : ' is'} already in "${targetNode.name}"`);
          clearDragState();
          return;
        }

        await moveTracksBatch(idsToMove, targetNode.id);
        const count = idsToMove.length;
        showToast(`Moved ${count} track${count > 1 ? 's' : ''} into "${targetNode.name}"`);
        clearDragState();
        setSelectedTrackIds(new Set());
        await loadTree(targetNode.id);
      } catch (err: any) {
        showToast(err?.message || 'Failed to move tracks into folder');
        clearDragState();
      }
      return;
    }

    // 2. Moving containers into active folder (or lifting to root when dropped on Profile root)
    if (nodeIds.length > 0) {
      const destParentId = isProfileRootDrop ? null : targetNode.id;
      const validIds = isProfileRootDrop
        ? nodeIds.filter(id => !isSystemNode(id))
        : nodeIds.filter(id => id !== targetNode.id && !isDescendant(tree, id, targetNode.id));
      if (validIds.length === 0) {
        showToast('Cannot move a container into itself or its own subfolder');
        clearDragState();
        return;
      }

      // Filter out containers that are already direct children of targetNode (or already at root)
      const nodesToMove = validIds.filter(id => {
        const n = findNodeById(tree, id);
        return n && (n.parent_id || null) !== destParentId;
      });

      if (nodesToMove.length === 0) {
        showToast(`Container${validIds.length > 1 ? 's are' : ' is'} already in "${targetNode.name}"`);
        clearDragState();
        return;
      }

      try {
        await Promise.all(nodesToMove.map(id => updateNode(id, { parent_id: destParentId })));
        const label = nodesToMove.length === 1
          ? `"${findNodeById(tree, nodesToMove[0])?.name || 'Container'}"`
          : `${nodesToMove.length} containers`;
        showToast(isProfileRootDrop ? `Moved ${label} to library root` : `Moved ${label} into "${targetNode.name}"`);
        clearDragState();
        setSelectedNodeIds(new Set());
        await loadTree(targetNode.id);
      } catch (err: any) {
        showToast(err?.message || 'Failed to move container into folder');
        clearDragState();
      }
      return;
    }

    clearDragState();
  };

  const handleTrackClick = (track: Track, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedNodeIds(new Set());

    const visibleTracks = activeFlatTracks;

    // Shift-click contiguous range selection across tracks
    if (e.shiftKey && lastSelectedTrackIdRef.current !== null && visibleTracks.length > 0) {
      const lastIdx = visibleTracks.findIndex(t => t.id === lastSelectedTrackIdRef.current);
      const currIdx = visibleTracks.findIndex(t => t.id === track.id);

      if (lastIdx !== -1 && currIdx !== -1) {
        const start = Math.min(lastIdx, currIdx);
        const end = Math.max(lastIdx, currIdx);
        const rangeTracks = visibleTracks.slice(start, end + 1);
        const rangeIds = rangeTracks.map(t => t.id);

        setSelectedTrackIds(prev => {
          const next = (e.metaKey || e.ctrlKey) ? new Set(prev) : new Set<number>();
          rangeIds.forEach(id => next.add(id));
          return next;
        });
        return;
      }
    }

    lastSelectedTrackIdRef.current = track.id;

    if (e.metaKey || e.ctrlKey) {
      setSelectedTrackIds(prev => {
        const next = new Set(prev);
        if (next.has(track.id)) next.delete(track.id);
        else next.add(track.id);
        return next;
      });
    } else {
      setSelectedTrackIds(new Set([track.id]));
    }
  };

  const handleTrackDoubleClick = (track: Track, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedNodeIds(new Set());
    lastSelectedTrackIdRef.current = track.id;

    if (e.metaKey || e.ctrlKey) {
      setSelectedTrackIds(prev => {
        const next = new Set(prev);
        if (next.has(track.id)) next.delete(track.id);
        else next.add(track.id);
        return next;
      });
    } else {
      setSelectedTrackIds(new Set([track.id]));
    }
  };

  const handleNodeClick = (
    node: LibraryNode,
    hasSubItems: boolean,
    isCollapsed: boolean,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    setSelectedTrackIds(new Set());

    // Sibling range selection across visible child albums / containers
    const visibleSiblingNodes = activeNode?.children || [];

    if (e.shiftKey && lastSelectedNodeIdRef.current && visibleSiblingNodes.length > 0) {
      const lastIdx = visibleSiblingNodes.findIndex(n => n.id === lastSelectedNodeIdRef.current);
      const currIdx = visibleSiblingNodes.findIndex(n => n.id === node.id);

      if (lastIdx !== -1 && currIdx !== -1) {
        const start = Math.min(lastIdx, currIdx);
        const end = Math.max(lastIdx, currIdx);
        const rangeNodes = visibleSiblingNodes.slice(start, end + 1);
        const rangeIds = rangeNodes.map(n => n.id);

        setSelectedNodeIds(prev => {
          const next = (e.metaKey || e.ctrlKey) ? new Set(prev) : new Set<string>();
          rangeIds.forEach(id => next.add(id));
          return next;
        });
        return;
      }
    }

    lastSelectedNodeIdRef.current = node.id;

    if (selectMultipleMode || e.shiftKey || e.metaKey || e.ctrlKey) {
      setSelectedNodeIds(prev => {
        const next = new Set(prev);
        if (next.has(node.id)) next.delete(node.id);
        else next.add(node.id);
        return next;
      });
    } else {
      const wasAlreadySelectedOnly = selectedNodeIds.size === 1 && selectedNodeIds.has(node.id);
      setSelectedNodeIds(new Set([node.id]));
      if (wasAlreadySelectedOnly && hasSubItems) {
        toggleSectionCollapse(node.id, isCollapsed);
      }
    }
  };

  // Keyboard keybinds for selected items without right-clicking
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (
        importModalOpen ||
        commandPaletteOpen ||
        newContainerOpen ||
        newTrackOpen ||
        moveTracksOpen ||
        nodeEditOpen ||
        editingLocalProfile ||
        backupOpen ||
        columnMenuOpen ||
        reviewNodeTarget ||
        reviewTrackTarget ||
        isModalWindowOpen()
      ) {
        return;
      }

      // Arrow & Action Navigation inside Library Drawer
      if (libraryShown) {
        const visible = flattenVisibleTree(displayedNavNodes, openNodes);
        const currentIdx = focusedLibNodeId ? visible.findIndex(n => n.id === focusedLibNodeId) : -1;

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (visible.length === 0) return;
          if (document.activeElement?.closest('.drawer-menu-header-row') || currentIdx === -1) {
            setFocusedLibNodeId(visible[0].id);
            return;
          }
          const nextIdx = currentIdx < visible.length - 1 ? currentIdx + 1 : 0;
          setFocusedLibNodeId(visible[nextIdx].id);
          return;
        }

        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (visible.length === 0) return;
          if (currentIdx <= 0) {
            const cmdkBtn = dropdownContainerRef.current?.querySelector<HTMLElement>('.drawer-cmdk-trigger-btn');
            if (cmdkBtn) {
              cmdkBtn.focus();
              setFocusedLibNodeId(null);
              return;
            }
          }
          const prevIdx = currentIdx > 0 ? currentIdx - 1 : visible.length - 1;
          setFocusedLibNodeId(visible[prevIdx].id);
          return;
        }

        if (e.key === 'ArrowRight') {
          if (currentIdx !== -1) {
            e.preventDefault();
            const node = visible[currentIdx];
            const hasChildren = node.children && node.children.length > 0;
            const isOpen = openNodes[node.id];

            if (hasChildren && !isOpen) {
              setOpenNodes(prev => ({ ...prev, [node.id]: true }));
              return;
            }

            const rowEl = document.getElementById(`lib-tree-node-${node.id}`);
            if (rowEl) {
              rowEl.querySelector<HTMLElement>('.node-info-btn')?.focus();
            }
            return;
          }
        }

        if (e.key === 'ArrowLeft') {
          if (currentIdx !== -1) {
            e.preventDefault();
            const node = visible[currentIdx];
            const rowEl = document.getElementById(`lib-tree-node-${node.id}`);

            if (rowEl && rowEl.contains(document.activeElement) && document.activeElement !== rowEl) {
              rowEl.focus();
              return;
            }

            const hasChildren = node.children && node.children.length > 0;
            const isOpen = openNodes[node.id];

            if (hasChildren && isOpen) {
              setOpenNodes(prev => ({ ...prev, [node.id]: false }));
              return;
            }

            const path = findNodePath(displayedNavNodes, node.id);
            if (path && path.length > 1) {
              const parent = path[path.length - 2];
              setFocusedLibNodeId(parent.id);
            }
            return;
          }
        }

        if (e.key === 'Enter') {
          if (currentIdx !== -1) {
            const node = visible[currentIdx];
            const rowEl = document.getElementById(`lib-tree-node-${node.id}`);
            if (rowEl && rowEl.contains(document.activeElement) && document.activeElement !== rowEl) {
              return;
            }
            e.preventDefault();
            if (e.metaKey || e.ctrlKey) {
              // ⌘↵ opens in a background tab, ⌘⇧↵ in a new tab you switch to (as with links in a browser)
              if (node) openInNewWorkspace(node, e.shiftKey);
              return;
            }
            selectNode(node, true, { exitProfileMode: true });
            return;
          }
        }
      }

      // Settings Modal on ⌘, / Ctrl+,
      if ((e.metaKey || e.ctrlKey) && (e.key === ',' || e.key === '<')) {
        e.preventDefault();
        openSettings();
        return;
      }

      // Export / Backup on ⌘E / Ctrl+E
      if ((e.metaKey || e.ctrlKey) && (e.key === 'e' || e.key === 'E')) {
        e.preventDefault();
        setBackupOpen(true);
        return;
      }

      // Back navigation: Backspace (when nothing selected), Alt+Left, or '['
      if (
        ((e.key === '[' && !e.altKey) || (e.altKey && !e.shiftKey && e.key === 'ArrowLeft') || (e.key === 'Backspace' && selectedNodeIds.size === 0 && selectedTrackIds.size === 0))
      ) {
        e.preventDefault();
        handleGoBack();
        return;
      }

      // Forward navigation: Alt+Right or ']'
      if ((e.key === ']' && !e.altKey) || (e.altKey && !e.shiftKey && e.key === 'ArrowRight')) {
        e.preventDefault();
        stepActiveTabRef.current(1);
        return;
      }

      // Quick filter focus on ⌘F / Ctrl+F
      if ((e.metaKey || e.ctrlKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        filterInputRef.current?.focus();
        return;
      }

      // Select All on ⌘A / Ctrl+A
      if ((e.metaKey || e.ctrlKey) && (e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        const hasChildren = activeNode?.children && activeNode.children.length > 0;
        const hasTracks = activeFlatTracks.length > 0;

        if (hasChildren && (selectedNodeIds.size > 0 || selectedTrackIds.size === 0)) {
          setSelectedTrackIds(new Set());
          setSelectedNodeIds(new Set(activeNode.children.map(c => c.id)));
          showToast(`Selected all ${activeNode.children.length} containers`);
        } else if (hasTracks) {
          setSelectedNodeIds(new Set());
          setSelectedTrackIds(new Set(activeFlatTracks.map(t => t.id)));
          showToast(`Selected all ${activeFlatTracks.length} tracks`);
        }
        return;
      }

      // Deselect All or Dismiss Popups on Escape
      if (e.key === 'Escape') {
        if (dykDrawerOpen) {
          e.preventDefault();
          setDykDrawerOpen(false);
          scheduleDyk(DYK_AFTER_READ_MS);
          return;
        }
        if (workspacePickerOpen) {
          e.preventDefault();
          setWorkspacePickerOpen(false);
          setWorkspacePickerSearch('');
          return;
        }
        if (selectedNodeIds.size > 0 || selectedTrackIds.size > 0) {
          e.preventDefault();
          setSelectedNodeIds(new Set());
          setSelectedTrackIds(new Set());
        }
        return;
      }

      // Toggle Album Completion Status on 'c' / 'C'
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'c' || e.key === 'C')) {
        if (selectedNode && selectedNode.type === 'Album') {
          e.preventDefault();
          handleToggleAlbumCompleted(selectedNode.tracks?.[0]?.a, selectedNode.name);
          return;
        }
        if (firstSelectedTrack && firstSelectedTrack.al) {
          e.preventDefault();
          handleToggleAlbumCompleted(firstSelectedTrack.a, firstSelectedTrack.al);
          return;
        }
        if (activeNode && activeNode.type === 'Album') {
          e.preventDefault();
          const activeArtist = activeNode.tracks?.[0]?.a || (activePath.length > 1 && activePath[activePath.length - 2]?.type === 'Artist' ? activePath[activePath.length - 2].name : '');
          handleToggleAlbumCompleted(activeArtist, activeNode.name);
          return;
        }
      }

      // Create New Container on 'n' / 'N'
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'n' || e.key === 'N')) {
        // On Recently Played (a system item) this makes a top-level folder.
        if (activeNode?.id.startsWith('discover:')) return;
        e.preventDefault();
        setNewContainerOpen(true);
        return;
      }

      // Add Track Manually on 't' / 'T'
      if (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 't' || e.key === 'T')) {
        if (activeNode?.id.startsWith('discover:') || isRecentlyPlayedNodeId(activeNode?.id)) return;
        if (isProfileNode(activeNode?.id) && !selectedNode) return;
        e.preventDefault();
        if (isProfileNode(activeNode?.id) && selectedNode) {
          setNewTrackTargetNode(selectedNode);
        }
        setNewTrackOpen(true);
        return;
      }

      // Copy (⌘C / Ctrl+C)
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === 'c' || e.key === 'C')) {
        const hasSelection = (window.getSelection()?.toString() || '').trim().length > 0;
        if (!hasSelection && (selectedTrackIds.size > 0 || selectedNodeIds.size > 0 || activeTrack || activeNode)) {
          e.preventDefault();
          copySelectedItems('copy');
          return;
        }
      }

      // Cut (⌘X / Ctrl+X)
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === 'x' || e.key === 'X')) {
        if (activeNode?.id.startsWith('discover:')) return;
        if (isProfileNode(activeNode?.id) && selectedTrackIds.size === 0 && selectedNodeIds.size === 0) return;
        const hasSelection = (window.getSelection()?.toString() || '').trim().length > 0;
        if (!hasSelection && (selectedTrackIds.size > 0 || selectedNodeIds.size > 0 || activeTrack || activeNode)) {
          e.preventDefault();
          copySelectedItems('cut');
          return;
        }
      }

      // Paste (⌘V / Ctrl+V)
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === 'v' || e.key === 'V')) {
        if (activeNode?.id.startsWith('discover:') || isProfileNode(activeNode?.id)) return;
        if (clipboard) {
          e.preventDefault();
          pasteClipboard();
          return;
        }
      }


      // Library Drawer Keybind: '/' to open/close drawer, rapid double-tap to pin
      if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === '/') {
        e.preventDefault();
        const now = Date.now();
        const timeSinceLast = now - lastSlashTapTimeRef.current;

        if (timeSinceLast > 0 && timeSinceLast < 280) {
          // Double-tap: PIN drawer
          lastSlashTapTimeRef.current = 0;
          if (slashTapTimeoutRef.current) {
            clearTimeout(slashTapTimeoutRef.current);
            slashTapTimeoutRef.current = null;
          }
          if (libraryDetachedRef.current) {
            setTreeDropdownOpen(true);
            setIsMenuPinned(prev => {
              const next = !prev;
              showToast(next ? 'Library pinned' : 'Library unpinned');
              return next;
            });
          } else {
            showLibraryRef.current('open');
          }
        } else {
          // Single-tap: Toggle drawer (open/close) unless double-tap follows
          lastSlashTapTimeRef.current = now;
          if (slashTapTimeoutRef.current) {
            clearTimeout(slashTapTimeoutRef.current);
          }
          slashTapTimeoutRef.current = setTimeout(() => {
            slashTapTimeoutRef.current = null;
            showLibraryRef.current('toggle');
          }, 240);
        }
        return;
      }

      // Music Search & Add keybind: 'a' / 'A', 's' / 'S', or ⌘I / Ctrl+I
      const isSearchShortcut =
        (!e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'a' || e.key === 'A' || e.key === 's' || e.key === 'S')) ||
        ((e.metaKey || e.ctrlKey) && (e.key === 'i' || e.key === 'I'));

      if (isSearchShortcut) {
        if (activeNode?.id.startsWith('discover:') || isRecentlyPlayedNodeId(activeNode?.id)) return;
        e.preventDefault();
        const targetId = selectedNode && !isRecentlyPlayedNodeId(selectedNode.id)
          ? selectedNode.id
          : firstSelectedTrack && !isRecentlyPlayedNodeId(firstSelectedTrack.node_id)
            ? (firstSelectedTrack.parent_id || 'uncategorized')
            : (!isRecentlyPlayedNodeId(activeNode?.id) && !isProfileNode(activeNode?.id) ? (activeNode?.id || 'uncategorized') : 'uncategorized');
        setSearchInitialQuery('');
        setSearchInitialTargetNodeId(targetId);
        setImportModalOpen(true);
        return;
      }

      // Container (Node) Shortcuts
      if (selectedNodeIds.size > 0) {
        if (selectedNode) {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (e.metaKey || e.ctrlKey) {
              openInNewWorkspace(selectedNode, e.shiftKey);
              return;
            }
            selectNode(selectedNode);
            return;
          }
          if (e.key === 'e' || e.key === 'E') {
            if (selectedNode.id.startsWith('discover:') || isRecentlyPlayedNodeId(selectedNode.id)) return;
            e.preventDefault();
            setNodeToEdit(selectedNode);
            setNodeEditOpen(true);
            return;
          }
          if (e.key === 'r' || e.key === 'R') {
            if (selectedNode.id.startsWith('discover:') || isRecentlyPlayedNodeId(selectedNode.id)) return;
            e.preventDefault();
            handleResolveNodeIsrcsAction(selectedNode);
            return;
          }
          if (e.key === 'a' || e.key === 'A') {
            if (selectedNode.id.startsWith('discover:') || isRecentlyPlayedNodeId(selectedNode.id)) return;
            e.preventDefault();
            setNewTrackOpen(true);
            return;
          }
        }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          if (Array.from(selectedNodeIds).some(id => id.startsWith('discover:') || isRecentlyPlayedNodeId(id))) return;
          e.preventDefault();
          if (selectedNodeIds.size === 1 && selectedNode) {
            handleDeleteNodeAction(selectedNode);
          } else {
            const nodesToDelete = Array.from(selectedNodeIds)
              .map(id => findNodeById(tree, id))
              .filter((n): n is LibraryNode => Boolean(n));
            handleBatchDeleteNodesAction(nodesToDelete);
          }
          return;
        }
      }

      // Track Shortcuts
      if (selectedTrackIds.size > 0) {
        if (e.key === 'r' || e.key === 'R') {
          if (activeNode?.id.startsWith('discover:') || isRecentlyPlayedNodeId(activeNode?.id)) return;
          e.preventDefault();
          if (selectedTrackIds.size === 1 && firstSelectedTrack) {
            handleResolveIsrcAction(firstSelectedTrack);
          } else {
            handleBatchResolveIsrcAction();
          }
          return;
        }
        if (e.key === 'm' || e.key === 'M') {
          if (activeNode?.id.startsWith('discover:') || isRecentlyPlayedNodeId(activeNode?.id)) return;
          e.preventDefault();
          setMoveTracksOpen(true);
          return;
        }
        if (e.key === 'Backspace' || e.key === 'Delete') {
          if (activeNode?.id.startsWith('discover:') || isRecentlyPlayedNodeId(activeNode?.id)) return;
          e.preventDefault();
          if (selectedTrackIds.size === 1 && firstSelectedTrack) {
            handleDeleteTrackAction(firstSelectedTrack);
          } else {
            handleBatchDeleteTracksAction();
          }
          return;
        }
      }

      // Rate Mode Shortcuts (when enabled and not typing in an input)
      if (
        appSettings.rateModeEnabled &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !reviewNodeTarget &&
        !reviewTrackTarget
      ) {
        const isReadOnlyCrate =
          Boolean(activeNode?.id.startsWith('discover:')) ||
          isRecentlyPlayedNodeId(activeNode?.id);

        if (!isReadOnlyCrate && selectedTrackIds.size > 0) {
          if (e.key >= '1' && e.key <= '5' && appSettings.rateScale === '5stars') {
            e.preventDefault();
            const canonical = fromScaleValue(parseInt(e.key, 10), '5stars');
            handleBatchRateTracks(Array.from(selectedTrackIds), canonical);
            return;
          }
          if (e.key >= '1' && e.key <= '9' && appSettings.rateScale !== '5stars') {
            e.preventDefault();
            const val = appSettings.rateScale === '10pt' ? parseInt(e.key, 10) : parseInt(e.key, 10) * 10;
            handleBatchRateTracks(Array.from(selectedTrackIds), fromScaleValue(val, appSettings.rateScale));
            return;
          }
          if (e.key === '0') {
            e.preventDefault();
            handleBatchRateTracks(Array.from(selectedTrackIds), null);
            return;
          }
          if (e.key === 'f' || e.key === 'F') {
            e.preventDefault();
            if (selectedTrackIds.size === 1 && firstSelectedTrack) {
              handleToggleTrackStandout(firstSelectedTrack);
            } else {
              const allStandouts = Array.from(selectedTrackIds).every(
                (id) => activeFlatTracks.find((t) => t.id === id)?.is_pick
              );
              handleBatchSetTracksStandout(Array.from(selectedTrackIds), !allStandouts);
            }
            return;
          }
          if ((e.key === 'v' || e.key === 'V') && firstSelectedTrack) {
            e.preventDefault();
            setReviewTrackTarget(firstSelectedTrack);
            return;
          }
        } else if (!isReadOnlyCrate && (e.key === 'v' || e.key === 'V')) {
          const targetNode = selectedNode || activeNode;
          if (targetNode && isReviewableNode(targetNode)) {
            e.preventDefault();
            setReviewNodeTarget(targetNode);
            return;
          }
        } else if (
          !isReadOnlyCrate &&
          (e.key === 'f' || e.key === 'F') &&
          playerState.currentTrack &&
          playerState.currentTrack.id > 0
        ) {
          e.preventDefault();
          handleToggleTrackStandout(playerState.currentTrack);
          return;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (slashTapTimeoutRef.current) {
        clearTimeout(slashTapTimeoutRef.current);
      }
    };
  }, [
    selectedNodeId,
    selectedNodeIds,
    selectedNode,
    selectedTrackIds,
    firstSelectedTrack,
    importModalOpen,
    commandPaletteOpen,
    newContainerOpen,
    newTrackOpen,
    moveTracksOpen,
    nodeEditOpen,
    editingLocalProfile,
    backupOpen,
    columnMenuOpen,
    activeNode,
    activeNodeId,
    activePath,
    activeTrack,
    clipboard,
    workspacePickerOpen,
    treeDropdownOpen,
    libraryShown,
    focusedLibNodeId,
    displayedNavNodes,
    openNodes,
    appSettings.disableWorkspaces,
    appSettings.rateModeEnabled,
    appSettings.rateScale,
    reviewNodeTarget,
    reviewTrackTarget,
    activeFlatTracks,
    playerState.currentTrack,
  ]);

  // Helper to sort tracks
  const sortTracks = (tracks: Track[]): Track[] => {
    if (!sortConfig) {
      return [...tracks].sort((a, b) => ((a.sort_order ?? 0) - (b.sort_order ?? 0)) || (a.id - b.id));
    }
    const { key, direction } = sortConfig;
    const mult = direction === 'asc' ? 1 : -1;

    return [...tracks].sort((a, b) => {
      let va: any = '';
      let vb: any = '';

      switch (key) {
        case 'track_no':
          va = a.sort_order ?? 0;
          vb = b.sort_order ?? 0;
          break;
        case 'title':
          va = a.t.toLowerCase();
          vb = b.t.toLowerCase();
          break;
        case 'artist':
          va = a.a.toLowerCase();
          vb = b.a.toLowerCase();
          break;
        case 'album':
          va = a.al.toLowerCase();
          vb = b.al.toLowerCase();
          break;
        case 'year':
          va = a.y || 0;
          vb = b.y || 0;
          break;
        case 'format':
          va = a.f.toLowerCase();
          vb = b.f.toLowerCase();
          break;
        case 'cat':
          va = a.c.toLowerCase();
          vb = b.c.toLowerCase();
          break;
        case 'bc':
          va = a.bc.toLowerCase();
          vb = b.bc.toLowerCase();
          break;
        case 'mbid':
          va = a.mb.toLowerCase();
          vb = b.mb.toLowerCase();
          break;
        case 'isrc':
          va = a.isrc.toLowerCase();
          vb = b.isrc.toLowerCase();
          break;
        case 'len':
          va = a.len || 0;
          vb = b.len || 0;
          break;
        case 'bpm':
          va = a.bpm || 0;
          vb = b.bpm || 0;
          break;
        case 'key':
          va = a.key.toLowerCase();
          vb = b.key.toLowerCase();
          break;
        case 'rating':
          va = isRated(a.rating) ? a.rating : -1;
          vb = isRated(b.rating) ? b.rating : -1;
          break;
        case 'notes':
          va = (a.review_notes || '').toLowerCase();
          vb = (b.review_notes || '').toLowerCase();
          break;
      }

      if (va > vb) return 1 * mult;
      if (va < vb) return -1 * mult;
      return ((a.sort_order ?? 0) - (b.sort_order ?? 0)) || (a.id - b.id);
    });
  };

  // Helper to sort container nodes (folders)
  const sortNodes = (nodes: LibraryNode[]): LibraryNode[] => {
    if (!sortConfig) return nodes;
    const { key, direction } = sortConfig;
    const mult = direction === 'asc' ? 1 : -1;

    return [...nodes].sort((a, b) => {
      let va: any = '';
      let vb: any = '';

      switch (key) {
        case 'track_no':
          va = a.sort_order ?? 0;
          vb = b.sort_order ?? 0;
          break;
        case 'title':
        case 'album':
          va = a.name.toLowerCase();
          vb = b.name.toLowerCase();
          break;
        case 'artist': {
          const artA = a.tracks?.[0]?.a || a.name;
          const artB = b.tracks?.[0]?.a || b.name;
          va = artA.toLowerCase();
          vb = artB.toLowerCase();
          break;
        }
        case 'year': {
          const ya = a.tracks?.[0]?.y || (a as any).year || 0;
          const yb = b.tracks?.[0]?.y || (b as any).year || 0;
          return (ya - yb) * mult;
        }
        case 'format':
          va = ((a as any).format || (a.tracks?.[0]?.f) || a.type).toLowerCase();
          vb = ((b as any).format || (b.tracks?.[0]?.f) || b.type).toLowerCase();
          break;
        case 'cat':
          va = (a.tracks?.[0]?.c || '').toLowerCase();
          vb = (b.tracks?.[0]?.c || '').toLowerCase();
          break;
        case 'len': {
          const la = flattenTracks(a).reduce((sum, t) => sum + (t.len || 0), 0);
          const lb = flattenTracks(b).reduce((sum, t) => sum + (t.len || 0), 0);
          return (la - lb) * mult;
        }
        case 'rating': {
          const sa = computeContainerReviewStats(a);
          const sb = computeContainerReviewStats(b);
          const ra = !isReviewableNode(a) ? -1 : isRated(a.rating) ? a.rating : sa.avgRating ?? -1;
          const rb = !isReviewableNode(b) ? -1 : isRated(b.rating) ? b.rating : sb.avgRating ?? -1;
          return (ra - rb) * mult;
        }
        case 'notes': {
          va = (a.review_notes || '').toLowerCase();
          vb = (b.review_notes || '').toLowerCase();
          break;
        }
        default:
          va = a.name.toLowerCase();
          vb = b.name.toLowerCase();
          break;
      }

      if (va > vb) return 1 * mult;
      if (va < vb) return -1 * mult;
      return 0;
    });
  };

  // Deep search predicate for tracks across title, artist, album, cat, barcode, MBID, ISRC, etc.
  // Every word of the query must appear somewhere in the track's fields; accents, curly quotes and
  // punctuation never stop a match (services/searchText)
  const trackMatches = (t: Track, query: string): boolean => {
    if (!query) return true;
    const q = parseSearchQuery(query);
    const notes = appSettings.rateModeEnabled ? [t.review_notes, ...(Array.isArray(t.review_tags) ? t.review_tags : [])] : [];
    return hayMatches(searchHay(t.t, t.a, t.al, t.c, t.bc, t.mb, t.isrc, t.f, t.key, t.y, t.bpm, ...notes), q);
  };

  // Deep recursive search predicate for folders at any depth
  const nodeMatchesSearch = (node: LibraryNode, query: string): boolean => {
    if (!query) return true;
    const q = query;
    if (hayMatches(searchHay(node.name, node.type), parseSearchQuery(q))) return true;
    if (node.tracks && node.tracks.some(t => trackMatches(t, q))) return true;
    if (node.children && node.children.some(child => nodeMatchesSearch(child, q))) return true;
    return false;
  };

  // Render tree node recursively in navigation submenu
  const renderTreeNode = (n: LibraryNode, depth: number) => {
    const hasChildren = n.children && n.children.length > 0;
    const isOpen = openNodes[n.id] ?? false;
    const isActive = activeNode?.id === n.id;
    const isSelected = selectedNodeIds.has(n.id);
    const isTarget = dropTargetNodeId === n.id;
    const isDragging = draggingNodeIds.includes(n.id) || draggingNodeId === n.id;
    const isSystem = isSystemNode(n.id);
    const isPinned = !isSystem && pinnedCrateIds.includes(n.id);

    return (
      <React.Fragment key={n.id}>
        <div
          id={`lib-tree-node-${n.id}`}
          className={`n ${isActive ? 'on' : ''} ${isSelected ? 'is-selected' : ''} ${isTarget ? 'is-drop-target' : ''} ${isDragging ? 'is-dragging' : ''} ${focusedLibNodeId === n.id ? 'is-keyboard-focused' : ''} ${isSystem ? 'is-system-folder' : ''}`}
          style={{ paddingLeft: `${6 + depth * 14}px` }}
          tabIndex={0}
          role="treeitem"
          aria-selected={isActive || isSelected}
          onClick={(e) => {
            if (e.shiftKey && lastSelectedNodeIdRef.current) {
              e.stopPropagation();
              setSelectedTrackIds(new Set());
              const flatVisible = flattenVisibleTree(tree, openNodes);
              const lastIdx = flatVisible.findIndex(item => item.id === lastSelectedNodeIdRef.current);
              const currIdx = flatVisible.findIndex(item => item.id === n.id);
              if (lastIdx !== -1 && currIdx !== -1) {
                const start = Math.min(lastIdx, currIdx);
                const end = Math.max(lastIdx, currIdx);
                const rangeIds = flatVisible.slice(start, end + 1).map(item => item.id);
                setSelectedNodeIds(prev => {
                  const next = (e.metaKey || e.ctrlKey) ? new Set(prev) : new Set<string>();
                  rangeIds.forEach(id => next.add(id));
                  return next;
                });
                return;
              }
            }
            lastSelectedNodeIdRef.current = n.id;

            if (e.shiftKey || e.metaKey || e.ctrlKey) {
              e.stopPropagation();
              setSelectedTrackIds(new Set());
              setSelectedNodeIds(prev => {
                const next = new Set(prev);
                if (next.has(n.id)) next.delete(n.id);
                else next.add(n.id);
                return next;
              });
            } else {
              selectNode(n, true, { exitProfileMode: true });
              if (hasChildren) {
                setOpenNodes(prev => ({ ...prev, [n.id]: !prev[n.id] }));
              }
            }
          }}
          onContextMenu={e => handleNodeContextMenu(e, n)}
          onAuxClick={e => {
            if (e.button === 1) {
              e.preventDefault();
              openInNewWorkspace(n, false);
            }
          }}
          draggable={!isSystem}
          onDragStart={e => !isSystem && handleNodeDragStart(e, n)}
          onDragEnd={handleDragEnd}
          onDragOver={e => handleNodeDragOver(e, n)}
          onDragLeave={e => handleNodeDragLeave(e, n)}
          onDrop={e => handleNodeDrop(e, n)}
        >
          <span
            className={`ar ${isOpen ? 'o' : ''} ${isPinned ? 'is-pinned' : ''}`}
            title={isPinned ? 'Pinned' : undefined}
            onClick={e => (hasChildren ? toggleNodeExpansion(n.id, e) : undefined)}
          >
            {hasChildren || isPinned ? '›' : ''}
          </span>
          <CoverArt
            id={n.id}
            src={n.cover_url || null}
            alt={n.name}
            size={18}
            type="folder"
            seed={n.name}
            rounded={3}
          />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', flex: 1, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span>{n.name}</span>
          </span>

          {/* Details popup (edit & pin live in there), only shown on hover / focus */}
          <button
            type="button"
            className={`node-info-btn ${crateInfo?.nodeId === n.id ? 'is-open' : ''}`}
            title={`About ${n.name}`}
            aria-label={`About ${n.name}`}
            aria-haspopup="dialog"
            aria-expanded={crateInfo?.nodeId === n.id}
            onClick={e => {
              e.stopPropagation();
              const anchor = e.currentTarget;
              setCrateInfo(prev => (prev?.nodeId === n.id ? null : { nodeId: n.id, anchor }));
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.stopPropagation();
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                document.getElementById(`lib-tree-node-${n.id}`)?.focus();
              }
            }}
          >
            <Info size={13} />
          </button>
        </div>
        {isOpen && hasChildren && n.children.map(c => renderTreeNode(c, depth + 1))}
      </React.Fragment>
    );
  };

  // Filtered nodes for the unified workspace crate selection popup
  const filteredPickerNodes = useMemo(() => {
    const baseNodes = displayedNavNodes;
    if (!workspacePickerSearch.trim()) return baseNodes;

    const q = workspacePickerSearch.trim().toLowerCase();
    const filterRec = (nodes: LibraryNode[]): LibraryNode[] => {
      const out: LibraryNode[] = [];
      for (const n of nodes) {
        const matchesSelf = n.name.toLowerCase().includes(q) || (n.type && n.type.toLowerCase().includes(q));
        const filteredChildren = n.children ? filterRec(n.children) : [];
        if (matchesSelf || filteredChildren.length > 0) {
          out.push({
            ...n,
            children: filteredChildren.length > 0 ? filteredChildren : n.children,
          });
        }
      }
      return out;
    };
    return filterRec(baseNodes);
  }, [displayedNavNodes, workspacePickerSearch]);

  // ---- New-tab picker: open tabs, pages, recently closed and the library, all from the keyboard ----
  type PickerMode = 'tab' | 'background' | 'current';
  /** Click: new tab. ⌘/Ctrl-click or middle-click: background tab. ⇧-click: this tab. */
  const pickerModeFrom = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; button?: number }): PickerMode =>
    e.button === 1 || ((e.metaKey || e.ctrlKey) && !e.shiftKey) ? 'background' : e.shiftKey && !(e.metaKey || e.ctrlKey) ? 'current' : 'tab';
  const closeWorkspacePicker = () => {
    setWorkspacePickerOpen(false);
    setWorkspacePickerSearch('');
  };
  const pickerOpenPage = (pageId: string, mode: PickerMode, meta?: { label?: string; cover?: string | null }) => {
    if (mode === 'current') {
      openPageInCurrentTab(pageId);
      closeWorkspacePicker();
      return;
    }
    openPageInNewTab(pageId, { switchTo: mode === 'tab', label: meta?.label, cover: meta?.cover, atEnd: true });
    // Background tabs keep the picker open, to open several
    if (mode === 'tab') closeWorkspacePicker();
  };
  const pickerRowHandlers = (open: (mode: PickerMode) => void) => ({
    'data-picker-row': true,
    onClick: (e: React.MouseEvent) => open(pickerModeFrom(e)),
    onAuxClick: (e: React.MouseEvent) => {
      if (e.button === 1) {
        e.preventDefault();
        open('background');
      }
    },
    onMouseDown: (e: React.MouseEvent) => {
      // No autoscroll on middle-click
      if (e.button === 1) e.preventDefault();
    },
  });

  // The rows above the library: open tabs, other pages and recently closed tabs, filtered by the search
  const pickerQuery = workspacePickerSearch.trim().toLowerCase();
  const pickerTabRows = useMemo(() => {
    if (!workspacePickerOpen) return [];
    return workspaces.filter(w => {
      if (!pickerQuery) return workspaces.length > 1;
      return describeTab(w).title.toLowerCase().includes(pickerQuery);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspacePickerOpen, workspaces, pickerQuery, tree, discoverNode, authUser]);
  const pickerFindPeopleRow = {
    id: 'find-people',
    title: pickerQuery ? `Find people matching "${workspacePickerSearch.trim()}"` : 'Find people…',
    sub: 'Search profiles on Yama',
    icon: <Users size={14} />,
    onOpen: () => {
      closeWorkspacePicker();
      setCommandPaletteInitialMode('profiles');
      setCommandPaletteOpen(true);
    },
  };
  // Not memoised: the rows' handlers must see the current tabs
  const pickerPageRows = (() => {
    if (!workspacePickerOpen) return [];
    const pages: { id: string; title: string; sub: string; icon: React.ReactNode; onOpen: (mode: PickerMode) => void }[] = [];
    pages.push({
      id: MEDIA_PAGE_ID,
      title: 'Media',
      sub: 'News, reviews and releases',
      icon: <Newspaper size={14} style={{ color: '#f3a87b' }} />,
      onOpen: mode => pickerOpenPage(MEDIA_PAGE_ID, mode),
    });
    pages.push({
      id: livePageId('home'),
      title: 'Live',
      sub: 'Concerts, shows and festivals',
      icon: <Ticket size={14} style={{ color: '#f3a87b' }} />,
      onOpen: mode => pickerOpenPage(livePageId('home'), mode),
    });
    if (authAuthenticated && !profileHiddenRef.current) {
      pages.push({
        id: LOCAL_PROFILE_NODE_ID,
        title: authUser?.displayName || 'Your profile',
        sub: authUser?.username ? `Your profile · @${authUser.username}` : 'Your profile',
        icon: <CoverArt src={authUser?.avatarUrl || null} alt="" size={18} type="artist" seed={authUser?.username || 'me'} rounded="full" />,
        onOpen: mode => pickerOpenPage(LOCAL_PROFILE_NODE_ID, mode),
      });
    }
    const filtered = pickerQuery ? pages.filter(p => `${p.title} ${p.sub}`.toLowerCase().includes(pickerQuery)) : pages;
    // While searching, "Find people" goes last (after the library), so ↵ opens the best match, not people search
    if (!pickerQuery) filtered.push(pickerFindPeopleRow);
    return filtered;
  })();
  const pickerClosedRows = useMemo(() => {
    if (!workspacePickerOpen) return [];
    const openIds = new Set(workspaces.map(w => w.nodeId));
    return closedTabs
      .map((t, index) => ({ tab: t, index }))
      .filter(({ tab }) => !openIds.has(tab.nodeId))
      .filter(({ tab }) => !pickerQuery || describeTab(tab).title.toLowerCase().includes(pickerQuery))
      .slice(0, pickerQuery ? 8 : 4);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspacePickerOpen, closedTabs, workspaces, pickerQuery, tree]);

  // Keyboard: ↑↓ move, → / ← open and fold folders, ↵ new tab, ⌘↵ background tab, ⇧↵ this tab
  const [pickerCursor, setPickerCursor] = useState(0);
  useEffect(() => {
    setPickerCursor(0);
  }, [workspacePickerSearch, workspacePickerOpen]);
  useEffect(() => {
    if (!workspacePickerOpen) return;
    const rows = workspacePickerRef.current?.querySelectorAll<HTMLElement>('[data-picker-row]');
    if (!rows) return;
    rows.forEach((r, i) => r.classList.toggle('is-cursor', i === pickerCursor));
    rows[pickerCursor]?.scrollIntoView({ block: 'nearest' });
  });
  const handlePickerKeyDown = (e: React.KeyboardEvent) => {
    const rows = Array.from(workspacePickerRef.current?.querySelectorAll<HTMLElement>('[data-picker-row]') || []);
    if (rows.length === 0) return;
    const cur = Math.min(pickerCursor, rows.length - 1);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setPickerCursor((cur + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      rows[cur]?.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey })
      );
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !workspacePickerSearch) {
      const nodeId = rows[cur]?.dataset.nodeId;
      const node = nodeId ? findNodeById(tree, nodeId) : null;
      if (node && node.children && node.children.length > 0) {
        e.preventDefault();
        setOpenNodes(prev => ({ ...prev, [node.id]: e.key === 'ArrowRight' }));
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      setPickerCursor((cur + (e.shiftKey ? -1 : 1) + rows.length) % rows.length);
    }
  };

  const renderPickerSectionHead = (label: string, extra?: React.ReactNode) => (
    <div className="workspace-picker-section-head">
      <span>{label}</span>
      {extra}
    </div>
  );

  const renderPickerTabRow = (ws: Workspace) => {
    const d = describeTab(ws);
    const isActive = ws.id === activeWorkspaceId;
    return (
      <div
        key={`ws-pick-tab-${ws.id}`}
        className={`workspace-picker-tree-item is-tab-row ${isActive ? 'is-active-view' : ''}`}
        title={isActive ? 'The tab you are on' : `Switch to "${d.title}"`}
        {...pickerRowHandlers(() => {
          activateTab(ws);
          closeWorkspacePicker();
        })}
      >
        <span className="workspace-picker-row-icon">{renderTabIcon(ws, 18)}</span>
        <span className="workspace-picker-item-name">{d.title}</span>
        <div className="workspace-picker-item-meta">
          {ws.pinned && <Pin size={10} className="workspace-picker-pin-mark" />}
          <span className="workspace-picker-type-badge">{isActive ? 'Current' : d.kind.split(' · ')[0]}</span>
          <button
            type="button"
            className="workspace-picker-row-close"
            title="Close tab"
            aria-label={`Close ${d.title}`}
            onClick={e => {
              e.stopPropagation();
              closeTabs([ws.id]);
            }}
          >
            <X size={11} />
          </button>
        </div>
      </div>
    );
  };

  const renderPickerTreeNode = (n: LibraryNode, depth: number) => {
    const hasChildren = n.children && n.children.length > 0;
    const isSearching = Boolean(workspacePickerSearch.trim());
    const isOpen = isSearching || (openNodes[n.id] ?? false);
    const isCurrentActive = activeNode?.id === n.id && !isMediaMode && !livePage && !publicProfileSlug && !isProfileMode;
    const openWs = workspaces.find(w => w.nodeId === pageIdForNode(n));

    return (
      <React.Fragment key={`ws-pick-${n.id}`}>
        <div
          className={`workspace-picker-tree-item ${isCurrentActive ? 'is-active-view' : ''} ${openWs ? 'is-open-ws' : ''}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          data-node-id={n.id}
          {...pickerRowHandlers(mode => {
            if (isDiscoverPageId(n.id)) discoverPagesRef.current.set(n.id, n);
            pickerOpenPage(pageIdForNode(n), mode);
          })}
          title={
            openWs
              ? `Switch to "${n.name}" (already open)`
              : `Open "${n.name}" in a new tab · ${mod('⌘')}-click: background · ⇧-click: this tab`
          }
        >
          <span
            className={`ar ${isOpen ? 'o' : ''}`}
            onClick={e => {
              if (hasChildren) {
                toggleNodeExpansion(n.id, e);
              }
            }}
          >
            {hasChildren ? '›' : ''}
          </span>
          <CoverArt
            id={n.id}
            src={n.cover_url || null}
            alt={n.name}
            size={18}
            type={n.type === 'Artist' ? 'artist' : n.type === 'Playlist' ? 'playlist' : n.type === 'Folder' ? 'folder' : 'album'}
            seed={n.name}
            heal={nodeArtNeed(n)}
            rounded={n.type === 'Artist' ? 'full' : 3}
          />
          <span className="workspace-picker-item-name">{n.name}</span>
          <div className="workspace-picker-item-meta">
            {openWs && <span className="workspace-picker-open-badge">Open</span>}
            {n.category && !isSystemNode(n.id) ? (
              <span className="workspace-picker-cat-badge">{n.category}</span>
            ) : null}
            <span className="workspace-picker-type-badge">{n.type}</span>
            {n.tracks && n.tracks.length > 0 && (
              <span className="workspace-picker-count-badge">{n.tracks.length}</span>
            )}
          </div>
        </div>
        {isOpen && hasChildren && n.children.map(c => renderPickerTreeNode(c, depth + 1))}
      </React.Fragment>
    );
  };

  // Render table rows recursively for current node and its children
  // Another person's library on their profile: the same table as your own, read-only.
  const renderReadOnlyLibraryTable = (library: LibraryNode[], ownerName: string): React.ReactNode => {
    const root: LibraryNode = { id: `public-library:${ownerName}`, parent_id: null, type: 'Folder', name: ownerName, sort_order: 0, children: library, tracks: [] };
    const fit = readOnlyTableFit;
    const shownCols = COLUMNS.filter(c => fit.shown.includes(c.key));
    const rows = renderSections(root, 0, { readOnly: true, fit });
    return (
      <div ref={readOnlyTableSizeRef} className={`tw is-read-only ${fit.titleMeta.length > 0 ? 'has-title-meta' : ''}`}>
        <table style={{ minWidth: fit.minWidth }}>
          <colgroup>
            {shownCols.map(col => {
              const colWidth = columnWidthFor(col.key, fit, readOnlyTableWidth);
              return <col key={col.key} style={colWidth ? { width: colWidth } : undefined} />;
            })}
            <col style={{ width: '36px' }} />
          </colgroup>
          <thead>
            <tr>
              {shownCols.map(col => {
                const isSorted = sortConfig && sortConfig.key === col.key;
                return (
                  <th
                    key={col.key}
                    onClick={() => handleSort(col.key)}
                    style={col.key === 'track_no' ? { textAlign: 'right', paddingRight: 10, width: 38 } : undefined}
                  >
                    {col.label}
                    {isSorted && (sortConfig.direction === 'asc' ? ' ↑' : ' ↓')}
                  </th>
                );
              })}
              <th style={{ width: 36 }} aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {rows.length > 0 ? rows : (
              <tr>
                <td colSpan={shownCols.length + 1} style={{ padding: '48px 20px', color: 'var(--mu)', textAlign: 'center' }}>
                  {filterText.trim() ? `Nothing matches “${filterText.trim()}”.` : `@${ownerName} hasn’t archived anything yet.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  };

  // opts.readOnly draws someone else's library with the same rows: no selection, dragging, menus or edits.
  const renderSections = (
    n: LibraryNode,
    depth: number,
    opts: { readOnly?: boolean; query?: string; fit?: ColumnFit; keys?: Map<string, number> } = {}
  ): React.ReactNode[] => {
    // One table render shares one set of row keys. The same release or track can appear twice (a Discover
    // discography that lists one album twice, a playlist holding a track twice), and two rows with one key
    // make React keep rows from the page before on screen. A repeat gets its own key instead.
    const keys = opts.keys ?? new Map<string, number>();
    if (!opts.keys) opts = { ...opts, keys };
    const rowKey = (k: string) => {
      const seen = keys.get(k) ?? 0;
      keys.set(k, seen + 1);
      return seen ? `${k}~${seen}` : k;
    };
    const ro = Boolean(opts.readOnly);
    const fit = opts.fit ?? trackTableFit;
    const activeCols = COLUMNS.filter(c => fit.shown.includes(c.key));
    // Someone else's library has no Filter menu, so only the search applies there.
    const useTrackFilters = !ro && trackFiltersActive;
    // Stacked (phone) rows indent nested crates less, leaving the room to the title.
    const indentStep = fit.stacked ? 10 : 18;
    const colSpan = activeCols.length + 1;
    const nodesOut: React.ReactNode[] = [];

    const q = (opts.query ?? filterText).trim().toLowerCase();

    // Filter tracks if filterText or Rate Mode filter is active
    let nodeTracks = n.tracks || [];
    if (q) {
      const containerMatchedDirectly = hayMatches(searchHay(n.name, n.type), parseSearchQuery(q));
      if (!containerMatchedDirectly) {
        nodeTracks = nodeTracks.filter(t => trackMatches(t, q));
      }
    }
    if (appSettings.rateModeEnabled && rateFilter !== 'all') {
      if (rateFilter === 'unrated') {
        nodeTracks = nodeTracks.filter(t => !isRated(t.rating));
      } else if (rateFilter === 'rated') {
        nodeTracks = nodeTracks.filter(t => isRated(t.rating));
      } else if (rateFilter === 'standouts') {
        nodeTracks = nodeTracks.filter(t => Boolean(t.is_pick));
      }
    }
    if (useTrackFilters) {
      nodeTracks = nodeTracks.filter(t => trackPassesFilters(t, trackFilters));
    }

    // Map each track in this container to its unique 1-based sequence
    const trackOrderMap = new Map<number, number>();
    const seenOrders = new Set<number>();
    let hasConflictingOrders = false;
    for (const t of (n.tracks || [])) {
      if (t.sort_order === undefined || t.sort_order <= 0 || seenOrders.has(t.sort_order)) {
        hasConflictingOrders = true;
        break;
      }
      seenOrders.add(t.sort_order);
    }

    (n.tracks || []).forEach((t, i) => {
      // If authentic unique positive sort_orders already exist, keep them; otherwise use clean sequential 1..N
      const num = hasConflictingOrders ? (i + 1) : (t.sort_order ?? (i + 1));
      trackOrderMap.set(t.id, num);
    });

    const sorted = sortTracks(nodeTracks);

    // Track rows
    sorted.forEach((t, idx) => {
      // A blank length, year or ISRC shows what smart healing found, and asks for it if not yet known
      // (server/heal/kinds/details.ts). The library row itself is never changed.
      const healedDetails = withHealedDetails(t);
      const detailsGap = healedDetails === t ? trackDetailsNeed(t) : null;
      if (detailsGap) reportGap(detailsGap);
      const isSelected = selectedTrackIds.has(t.id);
      const completionActiveForTrack = isNodeCompletionEnabled(n.id);
      const isTrackAlbumIncomplete = completionActiveForTrack && Boolean(t.al) && !isAlbumCompleted(t.a, t.al, completedAlbumKeys);
      nodesOut.push(
        <tr
          key={rowKey(`t-${t.id}`)}
          className={`t ${isSelected ? 's is-selected' : ''} ${draggingTrackIds.includes(t.id) ? 'is-dragging' : ''} ${isTrackAlbumIncomplete ? 'album-incomplete' : ''}`}
          tabIndex={0}
          role="row"
          draggable={!ro}
          onDragStart={ro ? undefined : e => handleTrackDragStart(e, t)}
          onDragEnd={ro ? undefined : handleDragEnd}
          onClick={ro ? undefined : e => handleTrackClick(t, e)}
          onDoubleClick={ro ? () => { if (!appSettings.disableMusicPreviews) playerService.playTrack(t, sorted, deezerSession?.arl); } : e => handleTrackDoubleClick(t, e)}
          onContextMenu={ro ? undefined : e => handleTrackContextMenu(e, t)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              const next = e.currentTarget.nextElementSibling as HTMLElement | null;
              if (next && next.classList.contains('t')) next.focus();
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              const prev = e.currentTarget.previousElementSibling as HTMLElement | null;
              if (prev && prev.classList.contains('t')) prev.focus();
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              const moreBtn = e.currentTarget.querySelector<HTMLElement>('.node-more-btn');
              if (moreBtn) moreBtn.focus();
            } else if (!ro && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              setSelectedTrackIds(prev => {
                const next = new Set(prev);
                if (next.has(t.id)) next.delete(t.id);
                else next.add(t.id);
                return next;
              });
              lastSelectedTrackIdRef.current = t.id;
            }
          }}
        >
          {activeCols.map((col, colIdx) => {
            const cellStyle = colIdx === 0 ? { paddingLeft: `${14 + depth * indentStep}px` } : undefined;
            const titleCellStyle = { paddingLeft: `${(colIdx === 0 ? (fit.stacked ? 8 : 14) : 6) + depth * indentStep}px` };

            if (col.key === 'track_no') {
              const trackNum = trackOrderMap.get(t.id) ?? (idx + 1);
              return (
                <td
                  key={col.key}
                  className="mono"
                  style={{
                    textAlign: 'right',
                    paddingRight: 10,
                    color: 'var(--mu)',
                    fontSize: '11px',
                    userSelect: 'none',
                    width: 38,
                  }}
                >
                  {trackNum}
                </td>
              );
            }
            if (col.key === 'title') {
              return (
                <td key={col.key} style={titleCellStyle}>
                  <div className="tree-node-cell" style={{ display: 'flex', alignItems: 'center', gap: 8, position: 'relative' }}>
                    {!appSettings.disableMusicPreviews && (
                      <button
                        type="button"
                        className="track-play-btn"
                        onMouseEnter={() => playerService.prewarmTrack(t)}
                        onClick={(e) => {
                          e.stopPropagation();
                          const isCurrent = playerState.currentTrack?.id === t.id;
                          if (isCurrent && playerState.isPlaying) {
                            playerService.pause();
                          } else if (isCurrent) {
                            playerService.resume();
                          } else {
                            playerService.playTrack(t, sorted, deezerSession?.arl);
                          }
                        }}
                        style={{
                          background: playerState.currentTrack?.id === t.id && playerState.isPlaying
                            ? 'rgba(255, 255, 255, 0.22)'
                            : 'rgba(255, 255, 255, 0.08)',
                          border: '1px solid ' + (playerState.currentTrack?.id === t.id && playerState.isPlaying
                            ? 'rgba(255, 255, 255, 0.45)'
                            : 'rgba(255, 255, 255, 0.15)'),
                          color: playerState.currentTrack?.id === t.id ? '#ffffff' : '#d4d4d8',
                          cursor: 'pointer',
                          padding: 0,
                          borderRadius: '50%',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: 20,
                          height: 20,
                          flexShrink: 0,
                          transition: 'all 0.15s ease',
                        }}
                        title={playerState.currentTrack?.id === t.id && playerState.isPlaying ? 'Pause' : isDlinked ? 'Play full track on Deezer' : 'Play 30s preview'}
                      >
                        {playerState.currentTrack?.id === t.id && playerState.isLoading ? (
                          <Loader2 size={11} className="animate-spin" />
                        ) : playerState.currentTrack?.id === t.id && playerState.isPlaying ? (
                          <Pause size={10} fill="currentColor" />
                        ) : (
                          <Play size={10} fill="currentColor" style={{ marginLeft: 1 }} />
                        )}
                      </button>
                    )}
                    <CoverArt
                      id={t.id}
                      src={t.cover_url || (n.type === 'Album' ? n.cover_url : null)}
                      alt={t.t}
                      size={24}
                      type="track"
                      seed={t.al || t.t || t.a}
                      heal={trackArtNeed(t)}
                      rounded={4}
                    />
                    {(() => {
                      const titleSpan = (
                        <span
                          className={`ttl ${playerState.currentTrack?.id === t.id ? 'is-playing' : ''}`}
                          tabIndex={0}
                          title={fit.titleMeta.length > 0 ? t.t : undefined}
                          style={playerState.currentTrack?.id === t.id ? { color: '#ffffff', fontWeight: 600 } : undefined}
                        >
                          {t.t}
                        </span>
                      );
                      if (fit.titleMeta.length === 0) return titleSpan;
                      // Artist, Album, Year or Format didn't fit as columns: show them under the title.
                      const metaItems = fit.titleMeta
                        .map(key => ({ key, value: titleMetaParts(t, [key])[0] }))
                        .filter((m): m is { key: typeof m.key; value: string } => Boolean(m.value));
                      return (
                        <div className="tlv-title-stack">
                          {titleSpan}
                          {metaItems.length > 0 && (
                            <span className="tlv-title-meta" title={metaItems.map(m => m.value).join(' · ')}>
                              {metaItems.map((m, i) => {
                                const go =
                                  ro ? null :
                                  m.key === 'artist' ? () => handleNavigateToArtist(t.a) :
                                  m.key === 'album' ? () => handleNavigateToAlbum(t.al, t.a) :
                                  null;
                                return (
                                  <React.Fragment key={m.key}>
                                    {i > 0 && <span className="tlv-sep">·</span>}
                                    {go ? (
                                      <span className="table-nav-link" onClick={e => { e.stopPropagation(); go(); }}>
                                        {m.value}
                                      </span>
                                    ) : (
                                      <span>{m.value}</span>
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                    {pageSocial && standoutFor(pageSocial, t.id) && <StandoutCount fact={standoutFor(pageSocial, t.id)} className="ttl-social" />}
                    {appSettings.rateModeEnabled && (
                      <div className="rate-title-meta" onClick={e => e.stopPropagation()}>
                        {!(ro || t.id < 0 || isRecentlyPlayedNodeId(t.node_id) || t.node_id?.startsWith('discover:')) && (
                          <button
                            type="button"
                            className={`rate-inline-standout-btn ${t.is_pick ? 'is-standout' : ''}`}
                            onClick={() => handleToggleTrackStandout(t)}
                            title={t.is_pick ? 'Standout (click to remove)' : 'Mark as Standout (F)'}
                          >
                            <Flame size={11} fill={t.is_pick ? 'currentColor' : 'none'} />
                          </button>
                        )}
                        {(() => {
                          const noteReadOnly = ro || t.id < 0 || isRecentlyPlayedNodeId(t.node_id) || Boolean(t.node_id?.startsWith('discover:'));
                          const hasNote = Boolean(t.review_notes && t.review_notes.trim());
                          if (noteReadOnly && !hasNote) return null;
                          const open = noteTarget?.trackId === t.id;
                          return (
                            <button
                              type="button"
                              data-note-anchor=""
                              className={`rate-inline-note-btn${hasNote ? ' has-note' : ''}${open ? ' is-open' : ''}`}
                              onClick={e => (open ? setNoteTarget(null) : openTrackNote(t, e.currentTarget, noteReadOnly))}
                              onDoubleClick={e => e.stopPropagation()}
                              title={hasNote ? t.review_notes : 'Add a note'}
                              aria-label={hasNote ? 'Edit note' : 'Add a note'}
                              aria-expanded={open}
                            >
                              {hasNote ? <MessageSquareText size={11} /> : <MessageSquarePlus size={11} />}
                            </button>
                          );
                        })()}
                        {Array.isArray(t.review_tags) && t.review_tags.slice(0, 2).map(tag => (
                          <span key={tag} className="rate-inline-tag-chip">
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </td>
              );
            }
            if (col.key === 'rating') {
              const isTrackReadOnly =
                ro ||
                t.id < 0 ||
                isRecentlyPlayedNodeId(t.node_id) ||
                Boolean(t.node_id?.startsWith('discover:'));
              return (
                <td key={col.key} style={cellStyle}>
                  <RatingControl
                    rating={t.rating}
                    scale={appSettings.rateScale}
                    size="compact"
                    readOnly={isTrackReadOnly}
                    onChange={(next) => handleRateTrack(t, next)}
                  />
                </td>
              );
            }
            if (col.key === 'notes') {
              const isTrackReadOnly =
                ro ||
                t.id < 0 ||
                isRecentlyPlayedNodeId(t.node_id) ||
                Boolean(t.node_id?.startsWith('discover:'));
              const hasNote = Boolean(t.review_notes && t.review_notes.trim());
              return (
                <td key={col.key} style={cellStyle}>
                  <button
                    type="button"
                    className={`rate-note-cell-btn ${hasNote ? 'has-note' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!ro) setReviewTrackTarget(t);
                    }}
                    title={hasNote ? t.review_notes : (isTrackReadOnly ? 'No notes' : 'Add review note (V)')}
                  >
                    {hasNote ? t.review_notes : (isTrackReadOnly ? '—' : '+ Note')}
                  </button>
                </td>
              );
            }
            if (col.key === 'artist') {
              return (
                <td key={col.key} style={cellStyle}>
                  {t.a ? (
                    <span
                      className="table-nav-link"
                      title={`Go to ${t.a}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleNavigateToArtist(t.a);
                      }}
                    >
                      {t.a}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
              );
            }
            if (col.key === 'album') {
              return (
                <td key={col.key} style={cellStyle}>
                  {t.al ? (
                    <span
                      className="table-nav-link"
                      title={`Go to ${t.al}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleNavigateToAlbum(t.al, t.a);
                      }}
                    >
                      {t.al}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
              );
            }
            if (col.key === 'year') return <td key={col.key} style={cellStyle}>{healedDetails.y || '—'}</td>;
            if (col.key === 'format') return <td key={col.key} style={cellStyle}>{t.f || '—'}</td>;
            if (col.key === 'cat') return <td key={col.key} style={cellStyle} className="mono">{t.c || '—'}</td>;
            if (col.key === 'bc') return <td key={col.key} style={cellStyle} className="mono">{t.bc || '—'}</td>;
            if (col.key === 'mbid') {
              const displayMbid = t.mb && t.mb.length > 8 ? `${t.mb.slice(0, 8)}…` : t.mb || '—';
              return (
                <td key={col.key} style={cellStyle} className="mono" title={t.mb}>
                  {displayMbid}
                </td>
              );
            }
            if (col.key === 'isrc') return <td key={col.key} style={cellStyle} className="mono">{healedDetails.isrc || '—'}</td>;
            if (col.key === 'len') return <td key={col.key} style={cellStyle} className="mono">{fmtDuration(healedDetails.len)}</td>;
            if (col.key === 'bpm') return <td key={col.key} style={cellStyle} className="mono">{t.bpm || '—'}</td>;
            if (col.key === 'key') return <td key={col.key} style={cellStyle} className="mono">{t.key || '—'}</td>;
            return <td key={col.key} style={cellStyle}>—</td>;
          })}
          <td style={{ width: 36, textAlign: 'right', paddingRight: 8 }}>
            {!ro && <button
              type="button"
              className="node-more-btn track-more-btn"
              title="More options"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                handleTrackContextMenu(e, t);
              }}
              onKeyDown={e => {
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const row = e.currentTarget.closest('tr');
                  row?.focus();
                }
              }}
            >
              <MoreHorizontal size={13} />
            </button>}
          </td>
        </tr>
      );
    });

    // Sub-containers aligned with table rows and structured in tree layout
    if (n.children && n.children.length > 0) {
      let nodeChildren = n.children;
      if (q) {
        nodeChildren = nodeChildren.filter(child => nodeMatchesSearch(child, q));
      }
      if (useTrackFilters) {
        nodeChildren = nodeChildren.filter(child => flattenTracks(child).some(t => trackPassesFilters(t, trackFilters)));
      }
      nodeChildren = sortNodes(nodeChildren);

      nodeChildren.forEach(child => {
        const isDiscoverAlbum = child.id.startsWith('discover:album:');
        const childTracks = flattenTracks(child);
        const hasSubItems = (child.children && child.children.length > 0) || childTracks.length > 0 || isDiscoverAlbum;
        const isCollapsed = q || useTrackFilters ? false : (hasSubItems ? isSectionCollapsed(child, depth) : true);
        const isNodeSelected = selectedNodeIds.has(child.id);
        const isDropTarget = dropTargetNodeId === child.id;
        const isDragging = draggingNodeIds.includes(child.id) || draggingNodeId === child.id;

        const isChildAlbum = child.type === 'Album';
        const childArtist = child.tracks?.[0]?.a || (n.type === 'Artist' ? n.name : (activeNode?.type === 'Artist' ? activeNode.name : ''));
        const isChildCompleted = isChildAlbum ? isAlbumCompleted(childArtist, child.name, completedAlbumKeys) : false;
        const completionActiveForChild = isNodeCompletionEnabled(child.id);
        const isAlbumIncomplete = completionActiveForChild && isChildAlbum && !isChildCompleted;
        const isAlbumCompletedState = completionActiveForChild && isChildAlbum && isChildCompleted;

        nodesOut.push(
          <tr
            key={rowKey(`h-${child.id}`)}
            className={`t container-row ${child.type.toLowerCase()}-row ${!hasSubItems ? 'is-empty' : ''} ${isNodeSelected ? 's is-selected' : ''} ${isDropTarget ? 'is-drop-target' : ''} ${isDragging ? 'is-dragging' : ''} ${isAlbumIncomplete ? 'album-incomplete' : ''} ${isAlbumCompletedState ? 'album-completed' : ''}`}
            tabIndex={0}
            role="row"
            data-context-type="node"
            data-node-id={child.id}
            draggable={!ro && !child.id.startsWith('discover:')}
            onDragStart={ro ? undefined : e => handleNodeDragStart(e, child)}
            onDragEnd={ro ? undefined : handleDragEnd}
            onDragOver={ro ? undefined : e => handleNodeDragOver(e, child)}
            onDragLeave={ro ? undefined : e => handleNodeDragLeave(e, child)}
            onDrop={ro ? undefined : e => handleNodeDrop(e, child)}
            onClick={ro ? (e => { e.stopPropagation(); if (hasSubItems) toggleSectionCollapse(child.id, isCollapsed); }) : e => handleNodeClick(child, hasSubItems, isCollapsed, e)}
            onDoubleClick={ro ? undefined : () => selectNode(child)}
            onContextMenu={ro ? undefined : e => handleNodeContextMenu(e, child)}
            onAuxClick={ro ? undefined : e => {
              if (e.button === 1) {
                e.preventDefault();
                openInNewWorkspace(child, false);
              }
            }}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                const next = e.currentTarget.nextElementSibling as HTMLElement | null;
                if (next && next.classList.contains('t')) next.focus();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const prev = e.currentTarget.previousElementSibling as HTMLElement | null;
                if (prev && prev.classList.contains('t')) prev.focus();
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                if (hasSubItems && isCollapsed) {
                  toggleSectionCollapse(child.id, isCollapsed);
                } else {
                  const moreBtn = e.currentTarget.querySelector<HTMLElement>('.node-more-btn');
                  if (moreBtn) moreBtn.focus();
                }
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                if (hasSubItems && !isCollapsed) {
                  toggleSectionCollapse(child.id, isCollapsed);
                }
              } else if (e.key === 'Enter') {
                e.preventDefault();
                if (ro) {
                  if (hasSubItems) toggleSectionCollapse(child.id, isCollapsed);
                } else selectNode(child);
              }
            }}
          >
            {activeCols.map((col, colIdx) => {
              const cellStyle = colIdx === 0 ? { paddingLeft: `${14 + depth * indentStep}px` } : undefined;
              const titleCellStyle = { paddingLeft: `${(colIdx === 0 ? (fit.stacked ? 8 : 14) : 6) + depth * indentStep}px` };

              if (col.key === 'track_no') {
                return (
                  <td
                    key={col.key}
                    style={{ textAlign: 'right', paddingRight: 10, color: 'transparent', fontSize: '11px', userSelect: 'none', width: 38 }}
                    className="mono"
                  >
                    —
                  </td>
                );
              }

              if (col.key === 'title') {
                return (
                  <td key={col.key} style={titleCellStyle}>
                    <div className="tree-node-cell" style={{ display: 'flex', alignItems: 'center', gap: 8, position: 'relative' }}>
                      {/* Expand / Collapse Chevron */}
                      {loadingAlbumIds.has(child.id) ? (
                        <span style={{ width: 14, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                          <Loader2 size={12} className="animate-spin" style={{ color: '#818cf8' }} />
                        </span>
                      ) : hasSubItems ? (
                        <span
                          className={`ar ${isCollapsed ? '' : 'o'}`}
                          title={isCollapsed ? 'Expand' : 'Collapse'}
                          onClick={e => {
                            e.stopPropagation();
                            toggleSectionCollapse(child.id, isCollapsed);
                          }}
                        >
                          ›
                        </span>
                      ) : (
                        <span className="ar empty" style={{ width: 14 }} />
                      )}

                      {/* CoverArt (Folders and Playlists keep their own container cover or procedural avatar, never borrowing track 1's cover) */}
                      <CoverArt
                        id={child.id}
                        src={child.type === 'Folder' || child.type === 'Playlist' ? (child.cover_url || null) : (child.cover_url || child.tracks?.[0]?.cover_url || null)}
                        alt={child.name}
                        size={24}
                        type={child.type === 'Artist' ? 'artist' : child.type === 'Playlist' ? 'playlist' : child.type === 'Folder' ? 'folder' : 'album'}
                        seed={child.name}
                        heal={nodeArtNeed(child, activeNode?.type === 'Artist' ? activeNode.name : '')}
                        rounded={child.type === 'Artist' ? 'full' : 4}
                      />

                      {/* Name */}
                      <span className="ttl container-ttl">
                        {child.name}
                      </span>
                      {isDiscoverAlbum && discoverMissing.has(child.id) && childTracks.length === 0 && (
                        <span className="container-elsewhere is-missing" title="Yama's catalogue has no tracks for this release yet. They are being looked for and will appear here when found.">
                          missing tracks
                        </span>
                      )}
                      {depth === 0 && elsewhereFolder.has(child.id) && (
                        <span className="container-elsewhere" title={`Filed in ${elsewhereFolder.get(child.id)}`}>
                          in {elsewhereFolder.get(child.id)}
                        </span>
                      )}
                      {appSettings.rateModeEnabled && isReviewableNode(child) && (() => {
                        const noteReadOnly = ro || child.id.startsWith('discover:') || isSystemNode(child.id);
                        const hasNote = Boolean(child.review_notes && child.review_notes.trim());
                        if (noteReadOnly && !hasNote) return null;
                        const open = noteTarget?.nodeId === child.id;
                        return (
                          <button
                            type="button"
                            data-note-anchor=""
                            className={`rate-inline-note-btn${hasNote ? ' has-note' : ''}${open ? ' is-open' : ''}`}
                            onClick={e => {
                              e.stopPropagation();
                              if (open) setNoteTarget(null);
                              else openNodeNote(child, e.currentTarget, noteReadOnly);
                            }}
                            onDoubleClick={e => e.stopPropagation()}
                            title={hasNote ? child.review_notes : `Add a note about this ${child.type === 'Artist' ? 'artist' : 'album'}`}
                            aria-label={hasNote ? 'Edit note' : 'Add a note'}
                            aria-expanded={open}
                          >
                            {hasNote ? <MessageSquareText size={11} /> : <MessageSquarePlus size={11} />}
                          </button>
                        );
                      })()}
                    </div>
                  </td>
                );
              }

              if ((col.key === 'rating' || col.key === 'notes') && !isReviewableNode(child)) {
                return <td key={col.key} style={cellStyle} />;
              }

              if (col.key === 'rating') {
                const childStats = computeContainerReviewStats(child);
                const isNodeReadOnly = ro || child.id.startsWith('discover:') || isSystemNode(child.id);
                return (
                  <td key={col.key} style={cellStyle}>
                    <RatingControl
                      rating={child.rating}
                      fallbackRating={childStats.avgRating}
                      scale={appSettings.rateScale}
                      size="compact"
                      readOnly={isNodeReadOnly}
                      onChange={(next) => handleRateNode(child, next)}
                    />
                  </td>
                );
              }

              if (col.key === 'notes') {
                const childStats = computeContainerReviewStats(child);
                const hasNote = Boolean(child.review_notes && child.review_notes.trim());
                const isNodeReadOnly = ro || child.id.startsWith('discover:') || isSystemNode(child.id);
                return (
                  <td key={col.key} style={cellStyle}>
                    <button
                      type="button"
                      className={`rate-note-cell-btn ${hasNote ? 'has-note' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!ro) setReviewNodeTarget(child);
                      }}
                      title={
                        hasNote
                          ? child.review_notes
                          : childStats.notesCount > 0
                            ? `${childStats.notesCount} track note(s) inside`
                            : 'Open container review'
                      }
                    >
                      {hasNote
                        ? child.review_notes
                        : childStats.notesCount > 0
                          ? `${childStats.notesCount} track note${childStats.notesCount === 1 ? '' : 's'}`
                          : isNodeReadOnly
                            ? '—'
                            : '+ Review'}
                    </button>
                  </td>
                );
              }

              if (col.key === 'artist') {
                const artistDisplay = child.type === 'Album'
                  ? (child.tracks?.[0]?.a || '—')
                  : child.type === 'Artist'
                    ? child.name
                    : '—';
                return (
                  <td key={col.key} style={cellStyle}>
                    {artistDisplay && artistDisplay !== '—' ? (
                      <span
                        className="table-nav-link"
                        title={`Go to ${artistDisplay}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNavigateToArtist(artistDisplay);
                        }}
                      >
                        {artistDisplay}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                );
              }

              if (col.key === 'album') {
                const albumDisplay = child.type === 'Album'
                  ? child.name
                  : child.type === 'Artist'
                    ? (child.children?.length ? `${child.children.length} ${child.children.length === 1 ? 'release' : 'releases'}` : '—')
                    : '—';
                const isClickableAlbum = child.type === 'Album';
                return (
                  <td key={col.key} style={cellStyle}>
                    {isClickableAlbum && albumDisplay && albumDisplay !== '—' ? (
                      <span
                        className="table-nav-link"
                        title={`Go to ${albumDisplay}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNavigateToAlbum(child.name, child.tracks?.[0]?.a);
                        }}
                      >
                        {albumDisplay}
                      </span>
                    ) : (
                      albumDisplay
                    )}
                  </td>
                );
              }

              if (col.key === 'year') {
                const yearDisplay = child.type === 'Album'
                  ? (child.tracks?.[0]?.y || (child as any).year || '—')
                  : '—';
                return <td key={col.key} style={cellStyle}>{yearDisplay}</td>;
              }

              if (col.key === 'format') {
                const formatDisplay = child.type === 'Album'
                  ? (child.tracks?.[0]?.f || (child as any).format || 'Album')
                  : child.type;
                return <td key={col.key} style={cellStyle}>{formatDisplay}</td>;
              }

              if (col.key === 'cat') {
                const catDisplay = child.type === 'Album' ? (child.tracks?.[0]?.c || '—') : '—';
                return <td key={col.key} style={cellStyle} className="mono">{catDisplay}</td>;
              }

              if (col.key === 'bc') {
                const bcDisplay = child.type === 'Album' ? (child.tracks?.[0]?.bc || '—') : '—';
                return <td key={col.key} style={cellStyle} className="mono">{bcDisplay}</td>;
              }

              if (col.key === 'mbid') {
                const mb = child.type === 'Album' ? (child.tracks?.[0]?.mb || '') : '';
                const displayMbid = mb && mb.length > 8 ? `${mb.slice(0, 8)}…` : mb || '—';
                return (
                  <td key={col.key} style={cellStyle} className="mono" title={mb || undefined}>
                    {displayMbid}
                  </td>
                );
              }

              if (col.key === 'isrc') {
                if (child.type === 'Album') {
                  const withIsrc = childTracks.filter(t => t.isrc && t.isrc !== '—').length;
                  return (
                    <td key={col.key} style={cellStyle} className="mono">
                      {childTracks.length > 0 ? `${withIsrc}/${childTracks.length}` : '—'}
                    </td>
                  );
                }
                return <td key={col.key} style={cellStyle}>—</td>;
              }

              if (col.key === 'len') {
                const totalSeconds = childTracks.reduce((p, x) => p + (x.len || 0), 0);
                const lenDisplay = totalSeconds > 0
                  ? fmtDuration(totalSeconds)
                  : (child as any).trackCount ? `${(child as any).trackCount} tracks` : (child.children?.length ? `${child.children.length} items` : '—');
                return <td key={col.key} style={cellStyle} className="mono">{lenDisplay}</td>;
              }

              if (col.key === 'bpm') return <td key={col.key} style={cellStyle}>—</td>;
              if (col.key === 'key') return <td key={col.key} style={cellStyle}>—</td>;

              return <td key={col.key} style={cellStyle}>—</td>;
            })}

            <td style={{ width: 36, textAlign: 'right', paddingRight: 8 }}>
              {!ro && !child.id.startsWith('discover:') && (
                <button
                  type="button"
                  className="node-more-btn"
                  title={`Manage ${child.name}`}
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setNodeToEdit(child);
                    setNodeEditOpen(true);
                  }}
                  onKeyDown={e => {
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      const row = e.currentTarget.closest('tr');
                      row?.focus();
                    }
                  }}
                >
                  <MoreHorizontal size={13} />
                </button>
              )}
            </td>
          </tr>
        );

        if (hasSubItems && !isCollapsed) {
          nodesOut.push(...renderSections(child, depth + 1, opts));
        }
      });
    }

    return nodesOut;
  };

  // Rate Mode in the page header: the filter tabs sit in the header's foot row next to the workspace tabs,
  // and the rated progress, average and the page's own rating sit on the header's right side.
  const showRateHeader = (node: LibraryNode | null | undefined): node is LibraryNode =>
    Boolean(node) && appSettings.rateModeEnabled && !isSystemNode(node!.id);

  // Off the Tracks tab (Overview, Discography, Following) the filters stay in place, greyed out and inactive,
  // so the header row never jumps. NOTE: curator tools are planned to live behind this element on those tabs later;
  // enable them here (per tab) rather than hiding the filters.
  const renderRateFilterTabs = (node: LibraryNode, disabled = false) => {
    // On an artist page the counts cover the same tracks its Tracks tab lists (albums filed elsewhere too)
    const stats = computeContainerReviewStats(node.id === activeNode?.id && tableNode ? tableNode : node);
    const total = stats.totalCount;
    const filters: { id: RateFilter; label: string; count: number }[] = [
      { id: 'all', label: 'All', count: total },
      { id: 'unrated', label: 'Unrated', count: total - stats.ratedCount },
      { id: 'rated', label: 'Rated', count: stats.ratedCount },
      { id: 'standouts', label: 'Standouts', count: stats.standoutCount },
    ];
    return (
      <div
        className={`rate-studio-tabs page-head-rate-tabs${disabled ? ' is-disabled' : ''}`}
        role="tablist"
        aria-label="Filter by review status"
        aria-disabled={disabled || undefined}
        title={disabled ? 'Rate filters apply to the Tracks tab' : undefined}
        onClick={e => e.stopPropagation()}
      >
        {filters.map(f => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={rateFilter === f.id}
            className={`rate-studio-tab ${rateFilter === f.id ? 'is-active' : ''} ${f.id === 'standouts' ? 'is-standouts' : ''}`}
            disabled={disabled}
            tabIndex={disabled ? -1 : undefined}
            onClick={() => { if (!disabled) setRateFilter(f.id); }}
          >
            {f.id === 'standouts' && <Star size={10} fill="currentColor" />}
            <span>{f.label}</span>
            <span className="rate-studio-tab-count mono">{f.count}</span>
          </button>
        ))}
      </div>
    );
  };

  /** What to match this page against in the libraries of people you follow (albums and artists). */
  const friendsQueryFor = (node: LibraryNode | null | undefined): FriendRatingsQuery | null => {
    if (!node || !isReviewableNode(node) || !node.name) return null;
    if (node.type === 'Artist') return { kind: 'artist', name: node.name };
    const parent = node.parent_id ? findNodeById(tree, node.parent_id) : null;
    let artist = parent?.type === 'Artist' ? parent.name : '';
    if (!artist && node.tracks.length) {
      const counts = new Map<string, number>();
      for (const t of node.tracks) if (t.a) counts.set(t.a, (counts.get(t.a) || 0) + 1);
      artist = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    }
    const keys: string[] = [];
    for (const t of node.tracks) {
      for (const k of [t.isrc, t.mb]) if (k && k !== '—' && !keys.includes(k)) keys.push(k);
      if (keys.length >= 40) break;
    }
    return { kind: 'album', name: node.name, artist, keys };
  };

  const renderRateStats = (node: LibraryNode) => {
    // On an artist page the counts cover the same tracks its Tracks tab lists (albums filed elsewhere too)
    const stats = computeContainerReviewStats(node.id === activeNode?.id && tableNode ? tableNode : node);
    const total = stats.totalCount;
    const ratedPct = total > 0 ? Math.round((stats.ratedCount / total) * 100) : 0;
    const isNodeReadOnly = node.id.startsWith('discover:') || isProfileNode(node.id);
    return (
      <div className="page-head-rate-stats" onClick={e => e.stopPropagation()}>
        <div
          className="page-head-rate-progress"
          title={`${stats.ratedCount} of ${total} tracks rated${stats.avgRating !== null ? ` · average ${formatRatingShort(stats.avgRating, appSettings.rateScale)}` : ''}`}
        >
          <div className="page-head-rate-figures">
            <span className="page-head-rate-pct mono">{ratedPct}%</span>
            <span className="page-head-rate-caption">
              rated · {stats.ratedCount}/{total}
              {stats.avgRating !== null && <> · avg <b className="mono">{formatRatingShort(stats.avgRating, appSettings.rateScale)}</b></>}
            </span>
          </div>
          <div className="rate-studio-meter page-head-rate-meter" aria-hidden="true">
            <div className="rate-studio-meter-fill" style={{ width: `${ratedPct}%` }} />
          </div>
        </div>
        {/* Folders keep the filters but can't be rated themselves; the full review opens here or from the hero pill (V) */}
        {isReviewableNode(node) && (
          <div className="page-head-rate-own">
            <span className="rate-studio-right-label">{node.type}</span>
            <RatingControl
              rating={node.rating}
              fallbackRating={stats.avgRating}
              scale={appSettings.rateScale}
              size="compact"
              readOnly={isNodeReadOnly}
              showLabel={true}
              onChange={(next) => handleRateNode(node, next)}
            />
            <button
              type="button"
              className="rate-studio-icon-btn"
              onClick={() => setReviewNodeTarget(node)}
              title="Open full review, criteria & notes (V)"
              aria-label="Open review"
            >
              <SquareArrowOutUpRight size={15} />
            </button>
            {/* Share it: send to friends in Yama, or copy a link (Index › Share); also in the page and row menus */}
            {(node.type === 'Album' || node.type === 'Artist') && !isRecentlyPlayedNodeId(node.id) && (
              <button
                type="button"
                className="rate-studio-icon-btn"
                onClick={() => {
                  const first = node.tracks?.[0];
                  openShareModal(
                    {
                      type: node.type === 'Artist' ? 'artist' : 'album',
                      title: node.name,
                      ...(node.type === 'Artist' ? {} : { artist: first?.a || undefined, album: node.name }),
                      cover_url: node.cover_url || node.tracks?.find(t => t.cover_url)?.cover_url || undefined,
                      ...(first?.y ? { year: first.y } : {}),
                    },
                    socialOn ? 'friends' : 'links'
                  );
                }}
                title={socialOn ? `Share or send this ${node.type.toLowerCase()} to a friend` : `Share this ${node.type.toLowerCase()}`}
                aria-label={`Share ${node.type.toLowerCase()}`}
              >
                <Share2 size={15} />
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  // The library window (and docked sidebar) shows only the library; it exists while the library is detached
  const renderLibraryDrawerPanel = (isDockedSidebar: boolean) => renderLibraryTreePanel(isDockedSidebar, 'window');

  /** Drag the Index window by its header: a free-floating drawer, with mouse, touch or pen. */
  const handleIndexDragStart = (e: React.PointerEvent) => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || appSettings.lockFloatingElements || isIndexSidebar) return;
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('input')) return;
    const el = indexWindowRef.current;
    if (!el) return;
    e.preventDefault();
    const pointerId = e.pointerId;
    const rect = el.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    const offsetY = e.clientY - rect.top;
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      ev.preventDefault();
      setIndexPos({
        x: Math.max(EDGE, Math.min(ev.clientX - offsetX, window.innerWidth - rect.width - EDGE)),
        y: Math.max(EDGE, Math.min(ev.clientY - offsetY, window.innerHeight - (indexShadedRef.current ? rect.height + EDGE : 120))),
      });
    };
    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      document.body.style.userSelect = '';
    };
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  /** The workspace dock's bar slot on Live's pages, as on Media. */
  const liveBarSlot = (
    <div
      ref={setWsBarSlot}
      className={`workspace-bar-slot media-bar-slot ${wsDragPhase !== 'idle' ? 'is-drop-zone' : ''} ${wsDragPhase === 'over-bar' ? 'is-over' : ''}`}
    />
  );

  /** The account page in the Index: the account when signed in, a way to sign in otherwise. */
  // Signing out (or deleting the account) lands on the front door, the splash
  const landSignedOut = (notice = '') => {
    collapseIndex();
    goIndexPage('home');
    setAuthModalOpen(false);
    setDeleteAccountOpen(false);
    setAuthNotice('');
    setSplashNotice(notice);
    setSplash('open');
    void handleAuthChange({ user: null, authenticated: false });
  };

  const renderIndexAccountPage = () =>
    authAuthenticated && authUser ? (
      <AccountPanel
        user={authUser}
        onUserChange={setAuthUser}
        onSignedOut={landSignedOut}
        onDeleteAccount={() => setDeleteAccountOpen(true)}
      />
    ) : (
      <div className="ix-subpage ix-account-signed-out">
        <p className="ix-intro">Signed out. Your library is saved in this browser.</p>
        <button type="button" className="ix-account-signin" onClick={() => setAuthModalOpen(true)}>
          Sign in or create an account
        </button>
      </div>
    );

  // The Index window: always there, rolled up into its header until hovered or clicked
  const renderIndexDrawerPanel = () => {
    const showingLibrary = !libraryDetached && libPanelView === 'library';
    const below = indexPage === 'tool' ? getIndexSubpageBelow() : null;
    const indexBackLabel = below
      ? `Back to ${below.title}`
      : indexPageParent(indexPage)
        ? `Back to ${indexPageTitle(indexPageParent(indexPage) ?? 'home')}`
        : 'Back to Index';
    if (showingLibrary) return renderLibraryTreePanel(false, 'index');
    return (
      <div className="drawer-library-expanded-panel ix-drawer-panel">
        <div
          className="drawer-menu-header-row ix-window-header"
          onPointerDown={handleIndexDragStart}
          onDoubleClick={handleIndexHeaderDoubleClick}
          title={isIndexSidebar ? undefined : `Drag to move · Double-click to ${indexShaded ? 'expand' : 'collapse'}`}
        >
          {indexPage !== 'home' && (
            <button
              type="button"
              className="drawer-category-toggle-btn ix-drawer-back"
              onClick={goIndexBack}
              title={indexBackLabel}
              aria-label={indexBackLabel}
            >
              <ArrowLeft size={12} />
            </button>
          )}
          <div className="ix-drawer-title">
            {indexPage === 'home' && <Compass size={12} />}
            <span key={indexPage} className="ix-drawer-title-text">{indexPageTitle(indexPage)}</span>
          </div>
          <button
            type="button"
            className="drawer-pin-compact-btn ix-collapse-btn"
            onClick={collapseIndex}
            title="Close"
            aria-label="Close the Index"
          >
            <X size={12} />
          </button>
        </div>
        <IndexDrawerPages
          page={indexPage}
          direction={indexDirection}
          data={indexData}
          rateScale={appSettings.rateScale}
          onNavigate={page => {
            goIndexPage(page);
            openIndex();
          }}
          onOpenNews={() => navigateToMedia()}
          onBack={goIndexBack}
          account={renderIndexAccountPage()}
          library={
            libraryDetached
              ? undefined
              : {
                  onOpen: () => {
                    setLibPanelView('library');
                    openIndex();
                  },
                  onDetach: () => {
                    setLibraryDetached(true);
                    setLibShaded(false);
                    setTreeDropdownOpen(true);
                  },
                }
          }
          settings={{
            section: settingsSection,
            onSelectSection: setSettingsSection,
            onOpenExport: () => setBackupOpen(true),
            isAppInstalled,
            onInstallApp: handleInstallApp,
            settings: appSettings,
            onUpdateSetting: handleUpdateAppSetting,
            deezerSession,
            onLinkArl: handleLinkArl,
            onUnlinkDeezer: handleUnlinkDeezer,
            onTriggerSyncRecentlyPlayed: handleSyncDeezerRecentlyPlayed,
            drawerSidebar,
            onSetDrawerSidebar: setDrawerSidebar,
          }}
          onOpenNode={nodeId => {
            const node = findNodeById(tree, nodeId);
            if (node) selectNode(node, true, { exitProfileMode: true });
          }}
        />
      </div>
    );
  };

  // Reusable Studio Dark Glass Library Drawer & Real Sidebar Panel
  // host 'window': the detached library's own window or docked sidebar (drag, dock, pin).
  // host 'index': the library as a page of the Index window (the Index is always pinned).
  const renderLibraryTreePanel = (isDockedSidebar: boolean, host: 'window' | 'index' = 'window') => (
    <div className={`drawer-library-expanded-panel lib-drawer-panel ${isDockedSidebar ? 'is-docked' : ''} ${host === 'index' ? 'is-in-index' : ''}`}>
      {/* Header in the Index's style: back, title, actions, pin. The search sits below it. */}
      <div
        className="drawer-menu-header-row"
        onPointerDown={host === 'index' ? handleIndexDragStart : undefined}
        onMouseDown={host === 'index' ? undefined : isDockedSidebar ? handleDockedHeaderDragStart : handleLibDragStart}
        onDoubleClick={host === 'index' ? handleIndexHeaderDoubleClick : handleLibHeaderDoubleClick}
        title={
          host === 'index'
            ? isIndexSidebar
              ? undefined
              : `Drag to move · Double-click to ${indexShaded ? 'expand' : 'collapse'}`
            : isDockedSidebar
              ? sidebarSetting !== 'off'
                ? undefined
                : 'Drag header to undock into floating window'
              : `Drag header to move · Drag to left/right edge to dock as real sidebar · Double-click to ${libShaded ? 'expand' : 'collapse'}`
        }
      >
        {/* Inside the Index, the library is one of its pages: back to the Index */}
        {host === 'index' && (
          <button
            type="button"
            className="drawer-category-toggle-btn lib-index-back-btn"
            onClick={() => {
              goIndexPage('home');
              setLibPanelView('index');
              openIndex();
            }}
            onMouseDown={e => e.stopPropagation()}
            title="Back to Index"
            aria-label="Back to Index"
          >
            <ArrowLeft size={12} />
          </button>
        )}
        <div className="ix-drawer-title">
          <Library size={12} />
          <span className="ix-drawer-title-text">Library</span>
        </div>
        {/* Add New Category Button */}
        <button
          type="button"
          className="drawer-category-toggle-btn"
          tabIndex={0}
          onClick={handleAddCategoryPrompt}
          onMouseDown={e => e.stopPropagation()}
          title="Create new Category section"
          aria-label="New Category"
        >
          <Plus size={12} />
        </button>

        {/* Detach the library from the Index into its own drawer, or put it back */}
        <button
          type="button"
          className="drawer-category-toggle-btn lib-detach-btn"
          onClick={() => {
            if (libraryDetached) {
              // Back into the Index, shown there
              setLibraryDetached(false);
              setLibPanelView('library');
              openIndex();
            } else {
              // Out into its own window; the Index goes back to its home
              setLibraryDetached(true);
              setLibShaded(false);
              setTreeDropdownOpen(true);
              setLibPanelView('index');
              goIndexPage('home');
            }
          }}
          onMouseDown={e => e.stopPropagation()}
          title={libraryDetached ? 'Put the library back in the Index' : 'Detach the library from the Index'}
          aria-label={libraryDetached ? 'Attach library to Index' : 'Detach library from Index'}
        >
          {libraryDetached ? <ArrowDownLeft size={12} /> : <ArrowUpRight size={12} />}
        </button>

        {/* Inside the Index: close the Index window */}
        {host === 'index' && (
          <button
            type="button"
            className="drawer-pin-compact-btn ix-collapse-btn"
            onClick={collapseIndex}
            onMouseDown={e => e.stopPropagation()}
            title="Close"
            aria-label="Close the Index"
          >
            <X size={12} />
          </button>
        )}

        {/* Pin: the library's own window only (the Index is always pinned) */}
        {host === 'window' && (
          <button
            type="button"
            className={`drawer-pin-compact-btn ${isMenuPinned ? 'is-pinned' : ''}`}
            tabIndex={0}
            onClick={() => setIsMenuPinned(!isMenuPinned)}
            onMouseDown={e => e.stopPropagation()}
            title={isMenuPinned ? 'Unpin window (click outside will close)' : 'Pin window (stay open)'}
            aria-label={isMenuPinned ? 'Unpin window' : 'Pin window'}
            onKeyDown={e => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                const visible = flattenVisibleTree(displayedNavNodes, openNodes);
                if (visible.length > 0) setFocusedLibNodeId(visible[0].id);
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                const cmdkBtn = dropdownContainerRef.current?.querySelector<HTMLElement>('.drawer-cmdk-trigger-btn');
                cmdkBtn?.focus();
              }
            }}
          >
            <Pin size={12} style={isMenuPinned ? { color: '#f59e0b', fill: '#f59e0b' } : undefined} />
          </button>
        )}
      </div>

      <div className="lib-drawer-find-wrap">
        <button
          type="button"
          className="drawer-cmdk-trigger-btn lib-drawer-find"
          tabIndex={0}
          onClick={() => {
            if (!isMenuPinnedRef.current && !isDockedSidebar) {
              setTreeDropdownOpen(false);
            }
            setCommandPaletteInitialMode('library');
            setCommandPaletteOpen(true);
          }}
          title={mod('Open Command Palette (⌘K)')}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              const visible = flattenVisibleTree(displayedNavNodes, openNodes);
              if (visible.length > 0) setFocusedLibNodeId(visible[0].id);
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              const pinBtn = dropdownContainerRef.current?.querySelector<HTMLElement>('.drawer-pin-compact-btn');
              pinBtn?.focus();
            }
          }}
        >
          <Search size={12} className="drawer-cmdk-icon" />
          <span className="drawer-cmdk-label">Find in Library</span>
          <kbd className="drawer-cmdk-kbd">{mod('⌘K')}</kbd>
        </button>
      </div>

      {/* Directory Tree List with Custom Scrollbar */}
      <div className="drawer-tree-list custom-fmsort-scrollbar">
        {loading ? (
          <div style={{ color: 'var(--mu)', padding: '16px 12px', fontSize: 12 }}>Loading library...</div>
        ) : tree.length === 0 ? (
          <div className="empty-sidebar-box" style={{ padding: 14 }}>
            <CoverArt size={28} type="folder" seed="Library" rounded={6} style={{ marginBottom: 6 }} />
            <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 3, color: '#f4f4f5' }}>Blank Library</div>
            <p style={{ fontSize: 11, color: 'var(--mu)', margin: '0 0 10px', lineHeight: 1.4 }}>
              No crates in your library yet.
            </p>
          </div>
        ) : (
          <>
            {/* 1. System items strip (Recently Played, …) — always on top, Discord-style */}
            {systemNavNodes.length > 0 && (
              <div className="drawer-system-section" role="group" aria-label="System">
                {systemNavNodes.map(n => renderTreeNode(n, 0))}
              </div>
            )}

                {/* 2. User-pinned folders */}
                {pinnedNavNodes.length > 0 && (
                  <div className="drawer-pinned-section">
                    {pinnedNavNodes.map(n => renderTreeNode(n, 0))}
                  </div>
                )}

                {pinnedNavNodes.length > 0 && (uncategorizedNavNodes.length > 0 || categorySections.length > 0) && (
                  <div className="drawer-section-divider" />
                )}

                {/* 3. Uncategorized folders (no header). Dropping a folder here clears its category. */}
                <div
                  className={`drawer-uncategorized-section ${isDragOverUncategorized ? 'is-drag-over' : ''} ${categorySections.length > 0 && uncategorizedNavNodes.length === 0 ? 'is-empty' : ''}`}
                  onDragOver={e => {
                    if (!e.dataTransfer.types.includes('text/fmsort-nodes') || categorySections.length === 0) return;
                    e.preventDefault();
                    setIsDragOverUncategorized(true);
                  }}
                  onDragLeave={e => {
                    const related = e.relatedTarget as Node | null;
                    if (related && (e.currentTarget as HTMLElement).contains(related)) return;
                    setIsDragOverUncategorized(false);
                  }}
                  onDrop={e => {
                    if (!e.dataTransfer.types.includes('text/fmsort-nodes') || categorySections.length === 0) return;
                    e.preventDefault();
                    setIsDragOverUncategorized(false);
                    handleDropOnCategory(e, null);
                  }}
                >
                  {uncategorizedNavNodes.map(n => renderTreeNode(n, 0))}
                </div>

                {/* 4. Folders sectioned by user-created categories */}
                {categorySections.map(sec => (
                  <div key={sec.category} className="drawer-category-section">
                    <div
                      className={`drawer-category-header ${dragOverCategory === sec.category ? 'is-drag-over' : ''}`}
                      onClick={() => {
                        if (renamingCategory === sec.category) return;
                        setCollapsedCategories(prev => {
                          const next = { ...prev, [sec.category]: !prev[sec.category] };
                          try { localStorage.setItem('fmsort_collapsed_categories', JSON.stringify(next)); } catch {}
                          return next;
                        });
                      }}
                      onDoubleClick={e => {
                        e.stopPropagation();
                        setRenamingCategory(sec.category);
                        setCategoryRenameDraft(sec.category);
                      }}
                      onDragOver={e => {
                        if (!e.dataTransfer.types.includes('text/fmsort-nodes')) return;
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'move';
                        setDragOverCategory(sec.category);
                      }}
                      onDragLeave={e => {
                        const related = e.relatedTarget as Node | null;
                        if (related && (e.currentTarget as HTMLElement).contains(related)) return;
                        setDragOverCategory(null);
                      }}
                      onDrop={e => {
                        if (!e.dataTransfer.types.includes('text/fmsort-nodes')) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setDragOverCategory(null);
                        handleDropOnCategory(e, sec.category);
                      }}
                      title={`${sec.category} (${sec.nodes.length}) · Drag folders here · Double-click to rename`}
                    >
                      <div className="drawer-category-title-wrap">
                        <span className={`drawer-category-chevron ${collapsedCategories[sec.category] ? 'collapsed' : ''}`}>
                          ▾
                        </span>
                        {renamingCategory === sec.category ? (
                          <input
                            className="drawer-category-rename-input"
                            autoFocus
                            value={categoryRenameDraft}
                            onClick={e => e.stopPropagation()}
                            onMouseDown={e => e.stopPropagation()}
                            onChange={e => setCategoryRenameDraft(e.target.value)}
                            onFocus={e => e.currentTarget.select()}
                            onKeyDown={e => {
                              e.stopPropagation();
                              if (e.key === 'Enter') handleRenameCategory(sec.category, categoryRenameDraft);
                              else if (e.key === 'Escape') setRenamingCategory(null);
                            }}
                            onBlur={() => handleRenameCategory(sec.category, categoryRenameDraft)}
                            aria-label={`Rename category ${sec.category}`}
                          />
                        ) : (
                          <span className="drawer-category-title">{sec.category}</span>
                        )}
                        <span className="drawer-category-count">{sec.nodes.length}</span>
                      </div>
                      <div className="drawer-category-actions" onClick={e => e.stopPropagation()}>
                        <button
                          type="button"
                          className="drawer-category-add-btn"
                          title={`Rename "${sec.category}"`}
                          aria-label={`Rename category ${sec.category}`}
                          onClick={() => {
                            setRenamingCategory(sec.category);
                            setCategoryRenameDraft(sec.category);
                          }}
                        >
                          <Edit3 size={10} />
                        </button>
                        <button
                          type="button"
                          className="drawer-category-add-btn is-danger"
                          title={`Delete "${sec.category}" (folders are kept)`}
                          aria-label={`Delete category ${sec.category}`}
                          onClick={() => handleDeleteCategory(sec.category)}
                        >
                          <Trash2 size={10} />
                        </button>
                        <button
                          type="button"
                          className="drawer-category-add-btn"
                          title={`Create new crate in "${sec.category}"`}
                          aria-label={`New crate in ${sec.category}`}
                          onClick={() => {
                            setNewContainerInitialCategory(sec.category);
                            setNewContainerOpen(true);
                          }}
                        >
                          <Plus size={11} />
                        </button>
                      </div>
                    </div>

                    {!collapsedCategories[sec.category] && (
                      <div className="drawer-category-children">
                        {sec.nodes.length === 0 ? (
                          <div className="drawer-category-empty-hint">
                            No folders yet. Drag folders here.
                          </div>
                        ) : (
                          sec.nodes.map(n => renderTreeNode(n, 0))
                        )}
                      </div>
                    )}
                  </div>
                ))}
          </>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Experiment: app-wide blurred backdrop from the item on screen (same look as the floating dock) */}
      {ambientStyle && (
        <div className="app-ambient" aria-hidden="true">
          <div key={ambientStyle.key} className="app-ambient-art" style={ambientStyle.style} />
        </div>
      )}
      <div className={`app-shell ${ambientStyle ? 'has-app-ambient' : ''} ${drawerArea.right - drawerArea.left < 700 ? 'is-narrow-page' : ''}`}>
        {/* Sidebar drawers: room for the Index sidebar (the Index window itself is fixed over it, so it keeps its page) */}
        {indexInset > 0 && indexSide === 'left' && (
          <div className="index-sidebar-spacer" aria-hidden="true" style={{ width: `${indexInset}px` }} />
        )}

        {/* Real Docked Library Sidebar (Left Dock) */}
        {isLibSidebarOpen && libDockSide === 'left' && (
          <aside
            className={`docked-library-sidebar dock-left studio-glass-panel ${isInteracting ? 'is-interacting' : ''}`}
            ref={dropdownContainerRef}
            style={{ width: `${libWidth}px` }}
          >
            {renderLibraryDrawerPanel(true)}
            <div
              className={`sidebar-dock-resize-handle handle-right ${isResizingDrawerRef.current ? 'is-resizing' : ''}`}
              onMouseDown={e => handleSidebarResizeStart(e, 'left')}
              title="Drag horizontally to resize sidebar"
            />
          </aside>
        )}

        {/* Main Viewport: Scrollable Content + Docked Integrated Footer */}
        <div className="main-viewport">
          {/* Top-Right Sticky Stack: Filter & Add Music Actions + Media Drawer Below */}
          {(() => {
            const addMusicWidth = addMusicRef.current?.getBoundingClientRect().width || 122;
            const targetFilterWidth = isMcActive && mcWidth > 0 ? Math.max(180, Math.round(mcWidth - addMusicWidth - 8)) : null;
            return (
              <div
                className={`top-right-sticky-stack ${isScrolled ? 'is-sticky-scrolled' : ''} ${isMcActive ? 'has-mc-active' : ''}`}
                style={{
                  '--mc-drawer-width': mcWidth ? `${mcWidth}px` : '560px',
                  '--mc-filter-width': targetFilterWidth ? `${targetFilterWidth}px` : '430px',
                } as React.CSSProperties}
              >
                {/* 1. Filter & Add Music Action Row (Anchored Top-Right) */}
                <div className="top-right-actions-row">
                  {/* Daily Archive Calendar & Arrow Wheel Switcher (next to Filter search on Media tab) */}
                  {isMediaMode && (
                    <MediaArchiveSwitcher
                      selectedDate={selectedMediaArchiveDate}
                      archives={mediaArchives}
                      onSelectDate={setSelectedMediaArchiveDate}
                    />
                  )}

                  {/* Filter Box (Live has its own search) */}
                  <div
                    className="header-filter-box"
                    hidden={Boolean(livePage)}
                    style={{ ...(targetFilterWidth ? { width: `${targetFilterWidth}px` } : {}), ...(livePage ? { display: 'none' } : {}) }}
                  >
                    <Search size={13} className="header-filter-icon" />
                    <input
                      ref={filterInputRef}
                      type="search"
                      className="header-filter-input"
                      placeholder="Filter page"
                      aria-label={mod('Filter page (⌘F)')}
                      value={filterText}
                      onChange={e => setFilterText(e.target.value)}
                    />
                    {!filterText && <kbd className="header-kbd header-filter-kbd" aria-hidden="true">{mod('⌘F')}</kbd>}
                    {filterText && (
                      <button
                        type="button"
                        className="header-filter-clear-btn"
                        onClick={() => setFilterText('')}
                        title="Clear filter"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  {/* Add Music Button with [A] keybind (only for editable library crates) */}
                  {!isMediaMode && !livePage && !activeNode?.id.startsWith('discover:') && !isRecentlyPlayedNodeId(activeNode?.id) && (
                    <div className="header-add-music-container" ref={addMusicRef}>
                      <button
                        type="button"
                        className={`header-add-music-btn ${addMusicMenuOpen ? 'active' : ''}`}
                        onClick={() => setAddMusicMenuOpen(!addMusicMenuOpen)}
                        title="Add Music (A)"
                      >
                        <Plus size={13} strokeWidth={2.4} />
                        <span>Add Music</span>
                        <kbd className="header-kbd">A</kbd>
                        <ChevronDown size={11} className={`header-add-music-arrow ${addMusicMenuOpen ? 'open' : ''}`} />
                      </button>

                      {addMusicMenuOpen && (
                        <div className="add-music-dropdown header-popover" style={{ right: 0, left: 'auto', top: 'calc(100% + 6px)', bottom: 'auto', minWidth: 260 }}>
                          <div className="add-music-head">Add to this page</div>
                          <button
                            type="button"
                            className="add-music-option"
                            onClick={() => {
                              setAddMusicMenuOpen(false);
                              const targetId = selectedNode
                                ? selectedNode.id
                                : firstSelectedTrack
                                  ? (firstSelectedTrack.parent_id || 'uncategorized')
                                  : (activeNode?.id && !isProfileNode(activeNode.id) ? activeNode.id : 'uncategorized');
                              setSearchInitialQuery('');
                              setSearchInitialTargetNodeId(targetId);
                              setImportModalOpen(true);
                            }}
                          >
                            <div className="add-music-icon is-import">
                              <Search size={14} />
                            </div>
                            <div className="add-music-text">
                              <div className="add-music-title">
                                <span>Search and import</span>
                                <kbd className="header-kbd">A</kbd>
                              </div>
                              <div className="add-music-desc">Find releases on Deezer and Discogs</div>
                            </div>
                          </button>

                          {(!isProfileNode(activeNode?.id) || selectedNode) && (
                            <button
                              type="button"
                              className="add-music-option"
                              onClick={() => {
                                setAddMusicMenuOpen(false);
                                if (isProfileNode(activeNode?.id) && selectedNode) {
                                  setNewTrackTargetNode(selectedNode);
                                }
                                setNewTrackOpen(true);
                              }}
                            >
                              <div className="add-music-icon is-manual">
                                <PenLine size={14} />
                              </div>
                              <div className="add-music-text">
                                <div className="add-music-title">
                                  <span>Add a track by hand</span>
                                  <kbd className="header-kbd">T</kbd>
                                </div>
                                <div className="add-music-desc">Type in the title, artist and details</div>
                              </div>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Profile Button in Header (accounts only): avatar with an accent ring, and a hover card */}
                  {authAuthenticated && (
                    <HeaderProfileButton
                      profile={localProfile}
                      avatarSrc={localProfile.avatarUrl || deezerSession?.user?.picture || null}
                      accent={profileAccentColor}
                      username={authUser?.username || ''}
                      role={authUser?.role}
                      stats={profileLibraryStats}
                      deezerSession={deezerSession}
                      onProfile={isProfileMode && isProfileNode(activeNode?.id)}
                      onToggle={() => {
                        if (isProfileMode && isProfileNode(activeNode?.id)) {
                          const fallbackNode = findNodeById(tree, workspaces.find(w => w.id === activeWorkspaceId)?.nodeId || '') || tree[0];
                          if (fallbackNode) {
                            selectNode(fallbackNode, true, { exitProfileMode: true });
                          }
                        } else {
                          navigateToProfile();
                        }
                      }}
                      onOpenTab={tab =>
                        guardUnsaved(() => {
                          if (!(isProfileMode && isProfileNode(activeNode?.id))) navigateToProfile();
                          setProfileTab(tab);
                        })
                      }
                      onEdit={() => {
                        if (!(isProfileMode && isProfileNode(activeNode?.id))) navigateToProfile();
                        window.setTimeout(() => window.dispatchEvent(new CustomEvent(EDIT_PROFILE_EVENT)), 0);
                      }}
                    />
                  )}

                </div>

                {/* 2. Media Control Drawer Slot (Resting below buttons, expands downwards smoothly) */}
                {!appSettings.disableMusicPreviews && (
                  <FloatingMediaDrawer
                    deezerSession={deezerSession}
                    onJumpToAlbum={handleJumpToAlbum}
                    onNavigateToArtist={handleNavigateToArtist}
                    onActiveChange={(active, width) => {
                      setIsMcActive(active);
                      if (width > 0) setMcWidth(width);
                    }}
                    resolveLatestTrack={(tr) => allLibraryTracks.find(t => t.id === tr.id) || tr}
                  />
                )}
              </div>
            );
          })()}

          <main
            className={`main-content-scroll ${dropTargetNodeId === 'empty-space' ? 'is-empty-drop-target' : ''}`}
            ref={mainScrollRef}
            onScroll={e => {
              if (e.target !== e.currentTarget) return;
              const top = e.currentTarget.scrollTop;
              setIsScrolled(top > 15);
              if (livePageRef.current) {
                pageScrollRef.current.live[livePageRef.current] = top;
              } else if (isMediaModeRef.current) {
                pageScrollRef.current.media = top;
              } else {
                pageScrollRef.current.library = top;
                pageScrollRef.current.libraryNodeId = activeNodeIdRef.current;
              }
            }}
            onDragOver={handleEmptySpaceDragOver}
            onDragLeave={handleEmptySpaceDragLeave}
            onDrop={handleEmptySpaceDrop}
          >
        {livePage ? (
          <Suspense fallback={<div className="page-shell" />}>
            {livePage === 'home' ? (
              <LivePage barSlot={liveBarSlot} />
            ) : (
              <LiveEventPage
                key={livePage}
                id={livePage}
                scale={appSettings.rateScale}
                barSlot={liveBarSlot}
                onLoaded={(id, e) => {
                  // The tab is named after the show, whenever its tab was made
                  const label = liveTitle(e);
                  setLiveTabMeta(prev => (prev[id]?.label === label ? prev : { ...prev, [id]: { label, cover: e.image || null } }));
                }}
              />
            )}
          </Suspense>
        ) : publicProfileSlug ? (
          <PublicProfilePage
            username={publicProfileSlug}
            wsDocked={wsSlotOpen}
            signedIn={authAuthenticated}
            rateScale={appSettings.rateScale}
            rateModeEnabled={appSettings.rateModeEnabled}
            onOpenOwnProfile={authAuthenticated ? () => navigateToProfile() : undefined}
            onOpenProfileSearch={() => {
              setCommandPaletteInitialMode('profiles');
              setCommandPaletteOpen(true);
            }}
            renderLibraryTable={renderReadOnlyLibraryTable}
            onOpenTasteItem={item => {
              // Your own copy when you have one, else its Discover page; a track opens its album
              if (item.kind === 'artist') void handleNavigateToArtist(item.name);
              else if (item.kind === 'album') void handleNavigateToAlbum(item.name, item.artist);
              else if (item.album) void handleNavigateToAlbum(item.album, item.artist);
              else if (item.artist) void handleNavigateToArtist(item.artist);
            }}
            onProfileLoaded={p => {
              const pageId = profilePageId(p.username);
              const label = p.displayName || `@${p.username}`;
              const cover = p.avatarUrl || null;
              setProfileTabMeta(prev =>
                prev[p.username]?.label === label && prev[p.username]?.cover === cover ? prev : { ...prev, [p.username]: { label, cover } }
              );
              setWorkspaces(prev =>
                prev.some(w => w.nodeId === pageId && (w.label !== label || w.cover !== cover))
                  ? prev.map(w => (w.nodeId === pageId ? { ...w, label, cover } : w))
                  : prev
              );
            }}
            renderBarSlot={inHero => (
              /* The workspace dock's bar slot, as on your own profile: without one it falls back to floating */
              <div
                ref={setWsBarSlot}
                className={`workspace-bar-slot${inHero ? ' is-in-hero' : ''} ${wsDragPhase !== 'idle' ? 'is-drop-zone' : ''} ${wsDragPhase === 'over-bar' ? 'is-over' : ''}`}
              />
            )}
          />
        ) : isMediaMode ? (
          <MediaCenterView
            filterText={filterText}
            onClearFilter={() => setFilterText('')}
            isMcActive={isMcActive}
            mcWidth={mcWidth}
            deezerSession={deezerSession}
            disableMusicPreviews={appSettings.disableMusicPreviews}
            libraryArtistNames={libraryArtistNames}
            selectedArchiveDate={selectedMediaArchiveDate}
            onSelectArchiveDate={setSelectedMediaArchiveDate}
            onArchivesLoaded={setMediaArchives}
            onNavigateToArtist={handleNavigateToArtist}
            onNavigateToAlbum={handleNavigateToAlbum}
            barSlot={
              <div
                ref={setWsBarSlot}
                className={`workspace-bar-slot media-bar-slot ${wsDragPhase !== 'idle' ? 'is-drop-zone' : ''} ${wsDragPhase === 'over-bar' ? 'is-over' : ''}`}
              />
            }
          />
        ) : activeNode ? (
          /* =========================================================================
             Container Detail View (Drilled Down View)
             ========================================================================= */
          <div
            className="container-detail-view page-enter"
            onContextMenu={handleTableContextMenu}
            onDragOver={handleEmptySpaceDragOver}
            onDragLeave={handleEmptySpaceDragLeave}
            onDrop={handleEmptySpaceDrop}
            onClick={() => {
              setSelectedNodeId(null);
              setSelectedTrackIds(new Set());
            }}
          >
            {/* Active Container Hero Banner with Discogs / Ambient Background Artwork */}
            {(() => {
              const isActiveAlbum = activeNode.type === 'Album';
              const activeArtist = activeNode.tracks?.[0]?.a || (activePath.length > 1 && activePath[activePath.length - 2]?.type === 'Artist' ? activePath[activePath.length - 2].name : '');
              const isActiveAlbumCompleted = isActiveAlbum ? isAlbumCompleted(activeArtist, activeNode.name, completedAlbumKeys) : false;
              const completionActiveForActive = isNodeCompletionEnabled(activeNode.id);
              const isActiveAlbumIncomplete = completionActiveForActive && isActiveAlbum && !isActiveAlbumCompleted;

              return hasHeroBanner(activeNode) && (
                <div className={`active-hero-banner ${isActiveAlbumIncomplete ? 'album-page-incomplete' : ''} ${activeNode.type === 'Profile' ? 'profile-hero-banner' : ''}`}>
                  {activeNode.type === 'Profile' ? (
                    <div className="hero-backdrop" aria-hidden="true">
                      <div
                        className="hero-backdrop-glow"
                        style={{
                          background: `radial-gradient(ellipse 85% 90% at 18% 30%, ${profileAccentColor}36 0%, transparent 70%), radial-gradient(ellipse 70% 70% at 85% 60%, ${getCratePalette(activeNode.name)[2]}26 0%, transparent 65%)`,
                          filter: 'blur(36px)',
                        }}
                      />
                      {profileCoverMosaic.length > 0 && (
                        <div className="profile-hero-mosaic">
                          {profileCoverMosaic.map((coverSrc, idx) => (
                            <div
                              key={`${coverSrc}-${idx}`}
                              className="profile-hero-mosaic-tile"
                              style={{ backgroundImage: `url(${coverSrc})` }}
                            />
                          ))}
                        </div>
                      )}
                      <div className="hero-backdrop-scrim" />
                    </div>
                  ) : heroBackdrop && activeNode.type !== 'Folder' && !isActiveAlbumIncomplete ? (
                    <div className="hero-backdrop" aria-hidden="true">
                      <div
                        className="hero-backdrop-glow"
                        style={{ backgroundImage: `url(${heroBackdrop})` }}
                      />
                      <div
                        className="hero-backdrop-artwork"
                        style={{ backgroundImage: `url(${heroBackdrop})` }}
                      />
                      <div className="hero-backdrop-scrim" />
                    </div>
                  ) : (
                    <div className="hero-backdrop" aria-hidden="true">
                      <div
                        className="hero-backdrop-glow"
                        style={{
                          background: isActiveAlbumIncomplete
                            ? 'radial-gradient(ellipse 90% 90% at 20% 30%, rgba(255, 255, 255, 0.03) 0%, transparent 70%)'
                            : `radial-gradient(ellipse 90% 90% at 20% 30%, ${getCratePalette(activeNode.name)[1]}2e 0%, transparent 70%), radial-gradient(ellipse 70% 70% at 80% 60%, ${getCratePalette(activeNode.name)[2]}24 0%, transparent 65%)`,
                          filter: 'blur(36px)',
                        }}
                      />
                      <div className="hero-backdrop-scrim" />
                    </div>
                  )}

                  {/* 1. TOP NAV BAR: Navigation button (../) and breadcrumb section ABOVE the header icon/type title */}
                  <div className="hero-top-nav-bar">
                    <div className="hero-nav-left">
                      {/* Breadcrumb path */}
                      <nav className="unified-crumbs" aria-label="Breadcrumb">
                        {activeNode.id.startsWith('discover:') ? (
                          <span
                            className="crumb-link root-crumb"
                            onClick={() => {
                              setCommandPaletteInitialMode('discover');
                              setCommandPaletteOpen(true);
                            }}
                            title={mod('Open Discover Search (⌘K)')}
                            style={{ color: '#818cf8', display: 'inline-flex', alignItems: 'center' }}
                          >
                            <Compass size={13} style={{ marginRight: 4 }} />
                            <span>Discover</span>
                          </span>
                        ) : isProfileMode || isProfileNode(activeNode.id) ? (
                          <span
                            className="crumb-link root-crumb"
                            onClick={() => {
                              setCommandPaletteInitialMode('profiles');
                              setCommandPaletteOpen(true);
                            }}
                            title={mod('Search profiles (⌘K, then ⌘3)')}
                            style={{ color: profileAccentColor, display: 'inline-flex', alignItems: 'center' }}
                          >
                            <User size={13} style={{ marginRight: 4 }} />
                            <span>Profile</span>
                          </span>
                        ) : (
                          <span
                            className="crumb-link root-crumb"
                            onClick={() => showLibrary('toggle')}
                            title="Toggle Library Navigation Drawer"
                          >
                            <Library size={13} style={{ marginRight: 4 }} />
                            <span>Library</span>
                          </span>
                        )}

                        {activePath.map((item, idx) => {
                          const isLast = idx === activePath.length - 1;
                          return (
                            <React.Fragment key={item.id}>
                              <span className="crumb-sep">/</span>
                              {isLast ? (
                                <b className="crumb-current">{item.name}</b>
                              ) : (
                                <span
                                  className="crumb-link"
                                  onClick={e => {
                                    if (e.metaKey || e.ctrlKey) {
                                      e.preventDefault();
                                      openInNewWorkspace(item, e.shiftKey);
                                      return;
                                    }
                                    selectNode(item);
                                  }}
                                  onAuxClick={e => {
                                    if (e.button === 1) {
                                      e.preventDefault();
                                      openInNewWorkspace(item, false);
                                    }
                                  }}
                                >
                                  {item.name}
                                </span>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </nav>
                    </div>

                    {/* Spacer for sticky top-right action stack so breadcrumbs do not collide */}
                    <div
                      className={`hero-top-actions-spacer ${isMcActive ? 'is-expanded' : ''}`}
                      style={isMcActive && mcWidth ? { minWidth: `min(${mcWidth}px, 48%)` } : undefined}
                    />
                  </div>

                  {/* 2. MAIN HERO CONTENT: Left side is Title & Meta; Right side is Actions across from title */}
                  <div className="active-hero-content">
                    <div className="hero-main-left">
                      <CoverArt
                        id={activeNode.id}
                        src={
                          activeNode.type === 'Folder' || activeNode.type === 'Playlist'
                            ? (activeNode.cover_url || null)
                            : activeNode.type === 'Artist' &&
                                (artistProfile?.priorityAll || artistProfile?.priorityFields?.includes('picture')) &&
                                artistProfile?.picture
                              ? artistProfile.picture
                              : (activeNode.cover_url ||
                                  activeNode.tracks?.[0]?.cover_url ||
                                  (activeNode.type === 'Artist' ? artistProfile?.picture : null) ||
                                  heroBackdrop)
                        }
                        alt={activeNode.name}
                        size={92}
                        type={activeNode.type === 'Artist' || activeNode.type === 'Profile' ? 'artist' : activeNode.type === 'Playlist' ? 'playlist' : activeNode.type === 'Folder' ? 'folder' : 'album'}
                        heal={activeNode.id.startsWith('discover:') ? null : nodeArtNeed(activeNode, activePath.length > 1 && activePath[activePath.length - 2]?.type === 'Artist' ? activePath[activePath.length - 2]!.name : '')}
                        seed={activeNode.type === 'Profile' ? (localProfile.handle || activeNode.name) : activeNode.name}
                        rounded={activeNode.type === 'Artist' || activeNode.type === 'Profile' ? 'full' : 8}
                        style={
                          activeNode.type === 'Profile'
                            ? { boxShadow: `0 0 0 2px ${profileAccentColor}88, 0 8px 24px rgba(0,0,0,0.6)` }
                            : undefined
                        }
                      />
                      <div className="active-hero-meta">
                        <div className="active-hero-badge-row">
                          <span className="active-hero-badge">
                            {activeNode.type.toUpperCase()}
                          </span>
                          {activeNode.id.startsWith('discover:') && (
                            <button
                              type="button"
                              className="save-discover-btn"
                              onClick={() => handleSaveDiscoverToLibrary()}
                              disabled={savingDiscover}
                              style={{
                                background: '#4f46e5',
                                color: '#fff',
                                border: 'none',
                                borderRadius: 5,
                                padding: '2px 9px',
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: savingDiscover ? 'wait' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                              }}
                              title="Save release to library"
                            >
                              <Plus size={11} strokeWidth={2.5} />
                              <span>{savingDiscover ? 'Saving...' : 'Save to Library'}</span>
                            </button>
                          )}
                          {completionActiveForActive && isActiveAlbum && isActiveAlbumCompleted && (
                            <button
                              type="button"
                              className="active-hero-status-btn completed"
                              onClick={() => handleToggleAlbumCompleted(activeArtist, activeNode.name, false)}
                              title="Mark album as incomplete"
                            >
                              <Check size={11} strokeWidth={3} />
                              <span>COMPLETED</span>
                            </button>
                          )}
                          {activeNode.type === 'Album' && activeNode.tracks?.[0]?.f && (
                            <span className="active-hero-tag">{activeNode.tracks[0].f}</span>
                          )}
                          {appSettings.rateModeEnabled && isReviewableNode(activeNode) && (() => {
                            const heroStats = computeContainerReviewStats(activeNode);
                            const heroScore = isRated(activeNode.rating) ? activeNode.rating : heroStats.avgRating;
                            const heroTier = getRatingTier(heroScore);
                            return (
                              <button
                                type="button"
                                className="active-hero-rate-pill"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReviewNodeTarget(activeNode);
                                }}
                                style={
                                  isRated(heroScore)
                                    ? {
                                        color: heroTier.color,
                                        background: heroTier.bg,
                                        borderColor: heroTier.border,
                                      }
                                    : undefined
                                }
                                title="Open Review (V)"
                              >
                                <Star size={11} fill={isRated(heroScore) ? 'currentColor' : 'none'} />
                                <span>
                                  {isRated(heroScore)
                                    ? `${formatRatingShort(heroScore, appSettings.rateScale)}${!isRated(activeNode.rating) ? ' avg' : ''}`
                                    : 'Review'}
                                </span>
                              </button>
                            );
                          })()}

                          {activeNode.type === 'Profile' && authAuthenticated && (
                            <button
                              type="button"
                              className={`hero-edit-profile-btn${editingLocalProfile ? ' is-on' : ''}`}
                              aria-pressed={editingLocalProfile}
                              onClick={() => {
                                setProfileTab('overview');
                                if (editingLocalProfile) guardUnsaved(() => setEditingLocalProfile(false));
                                else setEditingLocalProfile(true);
                              }}
                            >
                              <Edit3 size={11} aria-hidden="true" />
                              <span>{editingLocalProfile ? 'Editing' : 'Edit profile'}</span>
                            </button>
                          )}

                          {/* Unified Three-Dot Page Actions Menu */}
                          {!isSystemNode(activeNode.id) && (
                            <div className="hero-more-wrap" ref={heroMoreRef} onClick={e => e.stopPropagation()}>
                              <button
                                type="button"
                                className={`hero-more-btn ${heroMoreMenuOpen ? 'active' : ''}`}
                                onClick={() => setHeroMoreMenuOpen(prev => !prev)}
                                title="Page actions"
                                aria-label="Page actions"
                                aria-expanded={heroMoreMenuOpen}
                              >
                                <MoreHorizontal size={14} />
                              </button>

                              {heroMoreMenuOpen && (
                                <div className="hero-more-menu" role="menu">
                                  {activeNode.type === 'Profile' ? (
                                    <>
                                      <button
                                        type="button"
                                        className="ctx-item"
                                        onClick={() => {
                                          setHeroMoreMenuOpen(false);
                                          setProfileTab('overview');
                                          if (editingLocalProfile) guardUnsaved(() => setEditingLocalProfile(false));
                                else setEditingLocalProfile(true);
                                        }}
                                      >
                                        <Edit3 size={13} />
                                        <span className="ctx-item-label">
                                          {editingLocalProfile ? 'Cancel Editing' : 'Edit Profile'}
                                        </span>
                                      </button>
                                      {profileLibraryTracks.length > 0 && (
                                        <button
                                          type="button"
                                          className="ctx-item"
                                          onClick={() => {
                                            setHeroMoreMenuOpen(false);
                                            handleShufflePlayProfileLibrary();
                                          }}
                                        >
                                          <Shuffle size={13} />
                                          <span className="ctx-item-label">Shuffle Library</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        className="ctx-item"
                                        onClick={() => {
                                          setHeroMoreMenuOpen(false);
                                          handleCopyProfileCard();
                                        }}
                                      >
                                        <Copy size={13} />
                                        <span className="ctx-item-label">Copy Profile Card</span>
                                      </button>
                                      <div className="ctx-divider" />
                                      <button
                                        type="button"
                                        className="ctx-item"
                                        onClick={() => {
                                          setHeroMoreMenuOpen(false);
                                          setNewContainerOpen(true);
                                        }}
                                      >
                                        <FolderPlus size={13} />
                                        <span className="ctx-item-label">New Crate / Folder</span>
                                        <span className="ctx-item-shortcut">N</span>
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      {activeNode.type === 'Artist' && !activeNode.id.startsWith('discover:') && (
                                        <button
                                          type="button"
                                          className="ctx-item"
                                          onClick={() => {
                                            setHeroMoreMenuOpen(false);
                                            void openArtistInDiscover(activeNode.name);
                                          }}
                                        >
                                          <Compass size={13} />
                                          <span className="ctx-item-label">Open Discover Page</span>
                                        </button>
                                      )}

                                      {activeNode.type === 'Album' && !activeNode.id.startsWith('discover:') && (
                                        <>
                                          <button
                                            type="button"
                                            className="ctx-item"
                                            disabled={syncingTracklist}
                                            onClick={() => {
                                              setHeroMoreMenuOpen(false);
                                              handleSyncAlbumTracklist();
                                            }}
                                          >
                                            <RotateCcw size={13} className={syncingTracklist ? 'animate-spin' : undefined} />
                                            <span className="ctx-item-label">
                                              {syncingTracklist ? 'Syncing Tracklist...' : 'Sync Tracklist'}
                                            </span>
                                          </button>
                                          {activeAlbumHasDuplicates && (
                                            <button
                                              type="button"
                                              className="ctx-item"
                                              disabled={deduplicatingAlbumState}
                                              onClick={() => {
                                                setHeroMoreMenuOpen(false);
                                                handleDeduplicateAlbum();
                                              }}
                                            >
                                              <Layers size={13} style={{ color: '#fbbf24' }} />
                                              <span className="ctx-item-label">
                                                {deduplicatingAlbumState ? 'Deduplicating...' : 'Deduplicate Tracks'}
                                              </span>
                                            </button>
                                          )}
                                        </>
                                      )}

                                      {(activeNode.type === 'Album' || activeNode.type === 'Artist') && (
                                        <button
                                          type="button"
                                          className="ctx-item"
                                          onClick={() => {
                                            setHeroMoreMenuOpen(false);
                                            handleOpenShare({
                                              type: activeNode.type === 'Artist' ? 'artist' : 'album',
                                              title: activeNode.name,
                                              artist: activeNode.type === 'Artist' ? activeNode.name : (activeNode.tracks?.[0]?.a || ''),
                                              cover_url: activeNode.cover_url || activeNode.tracks?.[0]?.cover_url || heroBackdrop || undefined,
                                              year: activeNode.tracks?.[0]?.y,
                                              mb: activeNode.tracks?.[0]?.mb || undefined,
                                            });
                                          }}
                                        >
                                          <Share2 size={13} />
                                          <span className="ctx-item-label">Share {activeNode.type}</span>
                                        </button>
                                      )}

                                      {(activeNode.type === 'Artist' || activeNode.type === 'Album') && (
                                        <button
                                          type="button"
                                          className="ctx-item"
                                          onClick={() => {
                                            setHeroMoreMenuOpen(false);
                                            const isArtist = activeNode.type === 'Artist';
                                            const catalogId = activeNode.id.startsWith('discover:') ? activeNode.id.replace(/^discover:(artist|album):/, '') : undefined;
                                            void openReportProblem(
                                              {
                                                type: isArtist ? 'artist' : 'album',
                                                id: catalogId,
                                                name: activeNode.name,
                                                artist: isArtist ? undefined : activeNode.tracks?.find(t => t.a)?.a || (activePath.length > 1 && activePath[activePath.length - 2]?.type === 'Artist' ? activePath[activePath.length - 2]?.name : undefined),
                                                cover: activeNode.cover_url || heroBackdrop || undefined,
                                              },
                                              authAuthenticated
                                            );
                                          }}
                                        >
                                          <AlertTriangle size={13} />
                                          <span className="ctx-item-label">Report a problem</span>
                                        </button>
                                      )}

                                      {!activeNode.id.startsWith('discover:') && (
                                        <>
                                          <button
                                            type="button"
                                            className="ctx-item"
                                            onClick={() => {
                                              setHeroMoreMenuOpen(false);
                                              setNewContainerOpen(true);
                                            }}
                                          >
                                            <FolderPlus size={13} />
                                            <span className="ctx-item-label">New Sub-Crate</span>
                                            <span className="ctx-item-shortcut">N</span>
                                          </button>
                                          <button
                                            type="button"
                                            className="ctx-item"
                                            onClick={() => {
                                              setHeroMoreMenuOpen(false);
                                              setNodeToEdit(activeNode);
                                              setNodeEditOpen(true);
                                            }}
                                          >
                                            <Edit3 size={13} />
                                            <span className="ctx-item-label">Edit {activeNode.type}</span>
                                          </button>
                                        </>
                                      )}
                                    </>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        <h2 className="active-hero-title">{activeNode.name}</h2>
                        <div className="active-hero-sub">
                          {activeNode.type === 'Album' && activeNode.tracks?.[0]?.a && (
                            <span style={{ color: '#fafafa', fontWeight: 500 }}>{activeNode.tracks[0].a} · </span>
                          )}
                          {activeNode.type === 'Album' && activeNode.tracks?.[0]?.y ? (
                            <span>{activeNode.tracks[0].y} · </span>
                          ) : null}
                          {activeNode.type === 'Profile' ? (
                            <>
                              {/* The rest (level, counts, bio, links) is on the overview tab */}
                              <span style={{ color: '#fafafa', fontWeight: 500 }}>@{localProfile.handle}</span>
                            </>
                          ) : activeNode.type === 'Artist' ? (
                            activeFlatTracks.length > 0 ? (
                              <>
                                <span>{activeFlatTracks.length} {activeFlatTracks.length === 1 ? 'track' : 'tracks'}</span>
                                <span> · {fmtTotalRuntime(activeFlatTracks)}</span>
                              </>
                            ) : activeNode.children && activeNode.children.length > 0 ? (
                              <span>{activeNode.children.length} {activeNode.children.length === 1 ? 'release' : 'releases'}</span>
                            ) : null
                          ) : (
                            <>
                              <span>{activeFlatTracks.length} {activeFlatTracks.length === 1 ? 'track' : 'tracks'}</span>
                              {activeFlatTracks.length > 0 && <span> · {fmtTotalRuntime(activeFlatTracks)}</span>}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    {/* Right side of the header: rated progress, average and this page's own rating */}
                    {(() => {
                      const faces = pageSocial?.ratings?.count ? pageSocial.ratings : null;
                      if (!showRateHeader(activeNode) && !faces) return null;
                      const hasFollowingTab = hasPageTabs(activeNode) && pageTabsFor(activeNode, authAuthenticated).some(t => t.id === 'following');
                      return (
                        <div className={`hero-main-right${faces ? ' has-friends' : ''}`}>
                          {faces && (
                            <FollowFaces ratings={faces} scale={appSettings.rateScale} onOpen={hasFollowingTab ? () => setPageTab('following') : undefined} />
                          )}
                          {showRateHeader(activeNode) && renderRateStats(activeNode)}
                        </div>
                      );
                    })()}
                  </div>



                  {/* Foot of the header: the workspace tabs (when docked as a bar), the profile's tabs and the Rate Mode filters */}
                  <div className={`page-head-foot is-in-hero${wsSlotOpen ? '' : ' is-ws-floating'}`}>
                    <div
                      ref={setWsBarSlot}
                      className={`workspace-bar-slot is-in-hero ${wsDragPhase !== 'idle' ? 'is-drop-zone' : ''} ${wsDragPhase === 'over-bar' ? 'is-over' : ''}`}
                    />
                    {(activeNode.type === 'Profile' || showRateHeader(activeNode) || hasPageTabs(activeNode)) && (
                      <div className={`page-head-foot-tabs${activeNode.type === 'Profile' || hasPageTabs(activeNode) ? ' is-profile-tabs' : ''}`}>
                        {activeNode.type !== 'Profile' && hasPageTabs(activeNode) && (
                          <PageTabs node={activeNode} tab={pageTab} signedIn={authAuthenticated} onTabChange={setPageTab} />
                        )}
                        {activeNode.type === 'Profile' && (
                          <div ref={ownProfileTabsRef} className="pa-tabs-slide">
                          <ProfileTabs
                            tab={profileTab}
                            onTabChange={t => (t === profileTab ? undefined : guardUnsaved(() => setProfileTab(t)))}
                            tree={tree}
                            showFriends={Boolean(ownUsername)}
                            owner={{
                              label: `@${ownUsername || localProfile.handle || 'you'}`,
                              icon: <CoverArt src={localProfile.avatarUrl || null} alt="" size={16} type="artist" seed={ownUsername || localProfile.displayName} rounded="full" />,
                            }}
                          />
                          </div>
                        )}
                        {showRateHeader(activeNode) && renderRateFilterTabs(activeNode, activeNode.type !== 'Profile' && hasPageTabs(activeNode) && pageTab !== 'tracks')}
                      </div>
                    )}
                  </div>
                </div>
              ); })()}

            {/* Where the workspace dock sits as a bar, for pages without a hero header (those hold it at their foot) */}
            {!hasHeroBanner(activeNode) && (
              <div className="page-head-foot">
                <div
                  ref={setWsBarSlot}
                  className={`workspace-bar-slot ${wsDragPhase !== 'idle' ? 'is-drop-zone' : ''} ${wsDragPhase === 'over-bar' ? 'is-over' : ''}`}
                />
                {(showRateHeader(activeNode) || hasPageTabs(activeNode)) && (
                  <div className="page-head-foot-tabs">
                    {hasPageTabs(activeNode) && <PageTabs node={activeNode} tab={pageTab} signedIn={authAuthenticated} onTabChange={setPageTab} />}
                    {showRateHeader(activeNode) && renderRateFilterTabs(activeNode, hasPageTabs(activeNode) && pageTab !== 'tracks')}
                    {showRateHeader(activeNode) && renderRateStats(activeNode)}
                  </div>
                )}
              </div>
            )}


            {/* Profile tabs: History and Splats replace the crate table */}
            {activeNode.type === 'Profile' && (
              <>
                {profileTab === 'overview' && ownUsername && (
                  <div className="ss-who-host">
                    <WhoCanSeeThis />
                  </div>
                )}
                {profileTab === 'overview' && (
                  <ProfileOverview
                    person={{
                      username: ownUsername || localProfile.handle || '',
                      displayName: localProfile.displayName,
                      bio: localProfile.bio,
                      location: localProfile.location,
                      website: localProfile.website,
                      avatarUrl: localProfile.avatarUrl,
                      accentColor: localProfile.accentColor,
                      self: true,
                    }}
                    library={profileLibraryNodes}
                    tree={tree}
                    stats={profileLibraryStats}
                    rateScale={appSettings.rateScale}
                    onOpen={target => guardUnsaved(() => setProfileTab(target === 'friends' && !ownUsername ? 'library' : target))}
                    editor={profileEditor}
                  />
                )}
                {profileTab === 'friends' && ownUsername && (
                  <ProfileFriends key={ownUsername} username={ownUsername} name="you" signedIn own accent={localProfile.accentColor} />
                )}
                <ProfileActivity
                  tab={profileTab}
                  onTabChange={setProfileTab}
                  tree={tree}
                  library={profileLibraryNodes}
                  libraryTracks={profileLibraryTracks}
                  rateScale={appSettings.rateScale}
                  accent={localProfile.accentColor}
                />
              </>
            )}

            {/* A Discover artist page fills in every release's tracks in the background */}
            {discoverFill && discoverFill.id === activeNode.id && (pageTab === 'tracks' || pageTab === 'discography') && (
              <div className="discover-fill-strip" role="status" aria-live="polite">
                <Loader2 size={12} className="animate-spin" />
                <span>Loading {discoverFill.done} of {discoverFill.total} releases</span>
                <span className="discover-fill-bar" aria-hidden="true">
                  <span style={{ width: `${Math.round((discoverFill.done / Math.max(1, discoverFill.total)) * 100)}%` }} />
                </span>
              </div>
            )}

            {/* Overview, Discography and Following tabs of artist, album and crate pages (Tracks is the table below) */}
            {hasPageTabs(activeNode) && pageTab !== 'tracks' && (
              <PageOverview
                node={activeNode}
                tab={pageTab}
                tree={tree}
                plays={getSystemItems(tree)[0]?.tracks ?? []}
                scale={appSettings.rateScale}
                signedIn={authAuthenticated}
                friendsQuery={authAuthenticated ? friendsQueryFor(activeNode) : null}
                social={pageSocial}
                socialHint={!authAuthenticated}
                onOpenFollowing={() => setPageTab('following')}
                artistProfile={activeNode.type === 'Artist' ? artistProfile : null}
                artistProfileLoading={activeNode.type === 'Artist' && loadingProfile}
                onOpenArtist={handleNavigateToArtist}
                onOpenNode={node => {
                  if (node.id.startsWith('discover:') && !discoverNode?.children.some(c => c.id === node.id)) setDiscoverNode(node);
                  selectNode(node);
                }}
                onOpenTrack={track => {
                  setPageTab('tracks');
                  setSelectedTrackIds(new Set([track.id]));
                  window.setTimeout(() => document.querySelector('.tw tr.is-selected')?.scrollIntoView({ block: 'center' }), 60);
                }}
                onEdit={
                  activeNode.id.startsWith('discover:') || isSystemNode(activeNode.id)
                    ? undefined
                    : () => {
                        setNodeToEdit(activeNode);
                        setNodeEditOpen(true);
                      }
                }
              />
            )}

            {/* Table */}
            {!(activeNode.type === 'Profile' && profileTab !== 'library') && !(hasPageTabs(activeNode) && pageTab !== 'tracks') && (
              <ActiveFilterStrip
                filters={trackFilters}
                onFiltersChange={setTrackFilters}
                onClearAll={() => setTrackFilters(EMPTY_TRACK_FILTERS)}
              />
            )}
            <div
              ref={trackTableSizeRef}
              className={`tw ${dropTargetNodeId === 'empty-space' ? 'is-empty-drop-target' : ''} ${trackTableFit.titleMeta.length > 0 ? 'has-title-meta' : ''}`}
              style={(activeNode.type === 'Profile' && profileTab !== 'library') || (hasPageTabs(activeNode) && pageTab !== 'tracks') ? { display: 'none' } : undefined}
              onDragOver={handleEmptySpaceDragOver}
              onDragLeave={handleEmptySpaceDragLeave}
              onDrop={handleEmptySpaceDrop}
            >
                <table style={{ minWidth: tableMinWidth }}>
                  <colgroup>
                    {COLUMNS.filter(c => isColumnShown(c)).map(col => {
                      const colWidth = columnWidthFor(col.key, trackTableFit, trackTableWidth);
                      return <col key={col.key} style={colWidth ? { width: colWidth } : undefined} />;
                    })}
                    <col style={{ width: '36px' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      {COLUMNS.filter(c => isColumnShown(c)).map(col => {
                        const isSorted = sortConfig && sortConfig.key === col.key;
                        return (
                          <th
                            key={col.key}
                            onClick={() => handleSort(col.key)}
                            style={col.key === 'track_no' ? { textAlign: 'right', paddingRight: 10, width: 38 } : undefined}
                          >
                            {col.key === 'title' && trackTableFit.titleMeta.includes('artist') ? 'Title / Artist' : col.label}
                            {isSorted && (sortConfig.direction === 'asc' ? ' ↑' : ' ↓')}
                          </th>
                        );
                      })}
                      <th className="tlv-th">
                        <TrackListViewMenu
                          query={filterText}
                          onQueryChange={setFilterText}
                          filters={trackFilters}
                          onFiltersChange={setTrackFilters}
                          facets={activeTrackFacets}
                          rateFilter={appSettings.rateModeEnabled ? rateFilter : null}
                          onRateFilterChange={setRateFilter}
                          sort={sortConfig}
                          onSortChange={setSortConfig}
                          sortable={COLUMNS.filter(c => c.key !== 'notes' && c.key !== 'mbid' && c.key !== 'bc' && (c.key !== 'rating' || appSettings.rateModeEnabled))
                            .map(c => ({ key: c.key, label: c.key === 'track_no' ? 'Track no.' : c.label }))}
                          columns={COLUMNS.filter(c => c.key !== 'title' && (appSettings.rateModeEnabled || (c.key !== 'rating' && c.key !== 'notes')))
                            .map(c => ({ key: c.key, label: c.key === 'track_no' ? 'Track no. (#)' : c.label }))}
                          visible={visibleColumns}
                          onToggleColumn={(key, on) => setVisibleColumns(prev => ({ ...prev, [key]: on }))}
                          hiddenByWidth={trackTableFit.hidden}
                        />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const rows = renderSections(tableNode ?? activeNode, 0);
                      if (rows.length === 0) {
                        if (appSettings.rateModeEnabled && rateFilter !== 'all' && !filterText.trim() && activeFlatTracks.length > 0) {
                          return (
                            <tr>
                              <td
                                colSpan={COLUMNS.filter(c => isColumnShown(c)).length + 1}
                                style={{ padding: '48px 20px', color: 'var(--mu)', textAlign: 'center' }}
                              >
                                <div style={{ maxWidth: 380, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                  <Star size={28} style={{ color: '#fbbf24', marginBottom: 10 }} />
                                  <div style={{ fontWeight: 600, fontSize: 14, color: '#f4f4f5', marginBottom: 4 }}>
                                    No tracks match the &ldquo;{rateFilter}&rdquo; filter
                                  </div>
                                  <p style={{ fontSize: 12, margin: '0 0 14px', color: '#a1a1aa' }}>
                                    Switch back to All tracks to view the full crate.
                                  </p>
                                  <button type="button" className="p" onClick={() => setRateFilter('all')}>
                                    Show All Tracks
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        }
                        if (trackFiltersActive && activeFlatTracks.length > 0) {
                          return (
                            <tr>
                              <td
                                colSpan={COLUMNS.filter(c => isColumnShown(c)).length + 1}
                                style={{ padding: '48px 20px', color: 'var(--mu)', textAlign: 'center' }}
                              >
                                <div style={{ maxWidth: 380, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
                                  <div style={{ fontWeight: 600, fontSize: 14, color: '#f4f4f5' }}>No tracks match these filters</div>
                                  <button type="button" className="p" onClick={() => setTrackFilters(EMPTY_TRACK_FILTERS)}>
                                    Clear filters
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        }
                        if (filterText.trim()) {
                          const query = filterText.trim().toLowerCase();
                          const matchesInLibrary = allLibraryTracks.filter(t => trackMatches(t, query)).length;
                          return (
                            <tr>
                              <td
                                colSpan={COLUMNS.filter(c => isColumnShown(c)).length + 1}
                                style={{ padding: '60px 20px', color: 'var(--mu)', textAlign: 'center' }}
                              >
                                <div style={{ maxWidth: 420, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                  <Search size={32} style={{ color: '#71717a', marginBottom: 12 }} />
                                  <div style={{ fontWeight: 600, fontSize: 14, color: '#f4f4f5', marginBottom: 4 }}>
                                    No results for &ldquo;{filterText}&rdquo; in {activeNode.name}
                                  </div>
                                  <p style={{ fontSize: 12, margin: '0 0 16px', lineHeight: 1.4, color: '#a1a1aa' }}>
                                    {matchesInLibrary > 0
                                      ? `Found ${matchesInLibrary} matching track(s) in other crates in your library.`
                                      : 'No tracks or folders match your query.'}
                                  </p>
                                  <div style={{ display: 'flex', gap: 8 }}>
                                    <button
                                      type="button"
                                      className="p"
                                      onClick={() => setFilterText('')}
                                    >
                                      <span>Clear Filter</span>
                                    </button>
                                    {matchesInLibrary > 0 && tree.length > 0 && activeNode.id !== tree[0].id && !isProfileNode(activeNode.id) && (
                                      <button
                                        type="button"
                                        className="btn-ghost"
                                        onClick={() => selectNode(tree[0], true, { exitProfileMode: true })}
                                      >
                                        <span>Search in Library Root</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        if (isRecentlyPlayedNodeId(activeNode.id)) {
                          return (
                            <tr>
                              <td
                                colSpan={COLUMNS.filter(c => isColumnShown(c)).length + 1}
                                style={{ padding: '60px 20px', color: 'var(--mu)', textAlign: 'center' }}
                              >
                                <div style={{ maxWidth: 420, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                  <Radio size={36} style={{ color: '#38bdf8', marginBottom: 12 }} />
                                  <div style={{ fontWeight: 600, fontSize: 15, color: '#f4f4f5', marginBottom: 6 }}>
                                    No Recently Played Tracks
                                  </div>
                                  <p style={{ fontSize: 13, margin: '0 0 16px', lineHeight: 1.4, color: '#a1a1aa' }}>
                                    Sync your Deezer listening history to populate this smart crate with all your recently played tracks.
                                  </p>
                                  <button
                                    type="button"
                                    className="p"
                                    onClick={handleSyncDeezerRecentlyPlayed}
                                    disabled={isSyncingHistory}
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                                  >
                                    {isSyncingHistory ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />}
                                    <span>{isSyncingHistory ? 'Syncing History...' : 'Sync Deezer History Now'}</span>
                                  </button>
                                  {!tree.some(n => !isSystemNode(n.id)) && (
                                    <>
                                      <p style={{ fontSize: 13, margin: '22px 0 12px', lineHeight: 1.4, color: '#a1a1aa' }}>
                                        Your library has no folders yet. Start one to collect albums, artists and tracks.
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() => setNewContainerOpen(true)}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                                      >
                                        <Plus size={13} />
                                        <span>New folder</span>
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        if (activeNode.type === 'Profile') {
                          return (
                            <tr>
                              <td
                                colSpan={COLUMNS.filter(c => isColumnShown(c)).length + 1}
                                style={{ padding: '60px 20px', color: 'var(--mu)', textAlign: 'center' }}
                              >
                                <div style={{ maxWidth: 400, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                  <User size={36} style={{ color: '#38bdf8', marginBottom: 12 }} />
                                  <div style={{ fontWeight: 600, fontSize: 14, color: '#f4f4f5', marginBottom: 4 }}>
                                    {activeNode.name} has no crates yet
                                  </div>
                                  <p style={{ fontSize: 12, margin: '0 0 16px', lineHeight: 1.4 }}>
                                    Create a root crate or import releases to populate your indexed library.
                                  </p>
                                  <div style={{ display: 'flex', gap: 8 }}>
                                    <button
                                      type="button"
                                      className="p"
                                      onClick={() => setNewContainerOpen(true)}
                                    >
                                      <FolderPlus size={13} />
                                      <span>New Crate</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSearchInitialQuery('');
                                        setSearchInitialTargetNodeId('uncategorized');
                                        setImportModalOpen(true);
                                      }}
                                    >
                                      <Sparkles size={13} />
                                      <span>Import Releases</span>
                                    </button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        if (activeNode.type === 'Folder') {
                          return (
                            <tr>
                              <td
                                colSpan={COLUMNS.filter(c => isColumnShown(c)).length + 1}
                                style={{ padding: '60px 20px', color: 'var(--mu)', textAlign: 'center' }}
                              >
                                <div style={{ maxWidth: 400, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                  <Folder size={36} style={{ color: '#52525b', marginBottom: 12 }} />
                                  <div style={{ fontWeight: 600, fontSize: 14, color: '#f4f4f5', marginBottom: 4 }}>
                                    {activeNode.name} is empty
                                  </div>
                                  <p style={{ fontSize: 12, margin: '0 0 16px', lineHeight: 1.4 }}>
                                    Drag and drop crates or tracks here, or create a new sub-crate.
                                  </p>
                                  <button
                                    type="button"
                                    className="p"
                                    onClick={() => setNewContainerOpen(true)}
                                  >
                                    <FolderPlus size={13} />
                                    <span>New Sub-Crate</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        if (activeNode.type === 'Artist') {
                          return (
                            <tr>
                              <td
                                colSpan={COLUMNS.filter(c => isColumnShown(c)).length + 1}
                                style={{ padding: '60px 20px', color: 'var(--mu)', textAlign: 'center' }}
                              >
                                <div style={{ maxWidth: 400, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                  <Disc size={36} style={{ color: '#52525b', marginBottom: 12 }} />
                                  <div style={{ fontWeight: 600, fontSize: 14, color: '#f4f4f5', marginBottom: 16 }}>
                                    {activeNode.name} has no content yet
                                  </div>
                                  <div style={{ display: 'flex', gap: 8 }}>
                                    {activeNode.id.startsWith('discover:') ? (
                                      <button
                                        type="button"
                                        className="p"
                                        onClick={handleSaveDiscoverToLibrary}
                                        disabled={savingDiscover}
                                      >
                                        <Plus size={13} />
                                        <span>Save Artist to Library</span>
                                      </button>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          className="p"
                                          onClick={() => setImportModalOpen(true)}
                                        >
                                          <Search size={13} />
                                          <span>Search Catalog</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setNewTrackOpen(true)}
                                        >
                                          <Plus size={13} />
                                          <span>Add Track</span>
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr>
                            <td
                              colSpan={COLUMNS.filter(c => isColumnShown(c)).length + 1}
                              style={{ padding: '60px 20px', color: 'var(--mu)', textAlign: 'center' }}
                            >
                              <div style={{ maxWidth: 400, margin: '0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                <Disc size={36} style={{ color: '#52525b', marginBottom: 12 }} />
                                <div style={{ fontWeight: 600, fontSize: 14, color: '#f4f4f5', marginBottom: 4 }}>
                                  [{activeNode.type}] {activeNode.name} is empty
                                </div>
                                <p style={{ fontSize: 12, margin: '0 0 16px', lineHeight: 1.4 }}>
                                  Populate this container by searching Discogs &amp; Deezer or adding manual tracks.
                                </p>
                                <div style={{ display: 'flex', gap: 8 }}>
                                  <button className="p" onClick={() => setImportModalOpen(true)}>
                                    <Sparkles size={13} />
                                    <span>Import Releases</span>
                                  </button>
                                  <button onClick={() => setNewTrackOpen(true)}>
                                    <Plus size={13} />
                                    <span>Add Track</span>
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        );
                      }
                      return rows;
                    })()}
                  </tbody>
                </table>
              </div>
          </div>
        ) : null}
          </main>
        </div>

        {/* Real Docked Library Sidebar (Right Dock) */}
        {isLibSidebarOpen && libDockSide === 'right' && (
          <aside
            className={`docked-library-sidebar dock-right studio-glass-panel ${isInteracting ? 'is-interacting' : ''}`}
            ref={dropdownContainerRef}
            style={{ width: `${libWidth}px` }}
          >
            {renderLibraryDrawerPanel(true)}
            <div
              className={`sidebar-dock-resize-handle handle-left ${isResizingDrawerRef.current ? 'is-resizing' : ''}`}
              onMouseDown={e => handleSidebarResizeStart(e, 'right')}
              title="Drag horizontally to resize sidebar"
            />
          </aside>
        )}

        {indexInset > 0 && indexSide === 'right' && (
          <div className="index-sidebar-spacer" aria-hidden="true" style={{ width: `${indexInset}px` }} />
        )}

        {/* Music Search Slide-in Sidebar (Right Side) */}
        {importModalOpen && (
          <ErrorBoundary
            componentName="Music Search Sidebar"
            onReset={() => setImportModalOpen(false)}
          >
            <HybridSearchModal
              isOpen={importModalOpen}
              onClose={() => {
                setImportModalOpen(false);
                setSearchInitialQuery('');
                setSearchInitialTargetNodeId('');
                try {
                  const url = new URL(window.location.href);
                  if (url.searchParams.has('sear')) {
                    url.searchParams.delete('sear');
                    window.history.replaceState(window.history.state, '', url.pathname + (url.search || '') + url.hash);
                  }
                } catch {}
              }}
              currentNode={selectedNode || (isProfileNode(activeNode?.id) ? null : (activeNode ?? null))}
              allTreeNodes={tree}
              initialQuery={searchInitialQuery}
              initialTargetNodeId={searchInitialTargetNodeId}
              onImportSuccess={newDestId => {
                loadTree(isProfileNode(activeNodeId) ? activeNodeId : (activeNodeId || newDestId));
              }}
              lockFloatingElements={appSettings.lockFloatingElements}
              maxWidth={searchMaxWidth}
              onWidthChange={setSearchSidebarWidth}
              disableMusicPreviews={appSettings.disableMusicPreviews}
            />
          </ErrorBoundary>
        )}
      </div>

      {/* Metadata Edit Drawer */}
      <TrackEditDrawer
        track={activeTrack}
        isOpen={activeTrack !== null}
        readOnly={
          isRecentlyPlayedNodeId(activeTrack?.node_id) ||
          isRecentlyPlayedNodeId(activeNode?.id) ||
          Boolean(activeTrack?.node_id?.startsWith('discover:')) ||
          (activeTrack?.id !== undefined && activeTrack.id < 0)
        }
        onClose={() => setActiveTrack(null)}
        onTrackUpdated={() => loadTree(activeNodeId)}
        onTrackDeleted={() => {
          setActiveTrack(null);
          loadTree(activeNodeId);
        }}
        isDlinked={isDlinked}
        isPlaying={playerState.isPlaying && playerState.currentTrack?.id === activeTrack?.id}
        onPlay={t => playerService.playTrack(t, undefined, deezerSession?.arl)}
        onShareTrack={handleOpenShareTrack}
        rateModeEnabled={appSettings.rateModeEnabled}
        rateScale={appSettings.rateScale}
        availableTags={usedReviewTags}
        currentPlaybackSeconds={
          playerState.currentTrack?.id === activeTrack?.id ? playerState.currentTime : null
        }
      />

      {/* Rate Mode: Album / Crate Review Drawer */}
      <ReviewDrawer
        node={latestReviewNode}
        parentArtist={(() => {
          if (!latestReviewNode) return undefined;
          const p = findNodePath(tree, latestReviewNode.id) || [];
          return p.length > 1 && p[p.length - 2]?.type === 'Artist' ? p[p.length - 2].name : latestReviewNode.tracks?.[0]?.a;
        })()}
        isOpen={latestReviewNode !== null}
        onClose={() => setReviewNodeTarget(null)}
        onUpdated={() => loadTree(activeNodeId || undefined)}
        scale={appSettings.rateScale}
        availableTags={usedReviewTags}
        showCriteria={appSettings.rateShowCriteria}
        readOnly={
          Boolean(latestReviewNode?.id.startsWith('discover:')) ||
          isProfileNode(latestReviewNode?.id) ||
          isSystemNode(latestReviewNode?.id)
        }
        onPlayTrack={(t) => playerService.playTrack(t, latestReviewNode?.tracks, deezerSession?.arl)}
        onInspectTrack={(t) => {
          setReviewNodeTarget(null);
          setActiveTrack(t);
        }}
      />

      {noteTarget && (
        <NotePopover
          key={noteTarget.subject.key}
          subject={noteTarget.subject}
          anchor={noteTarget.anchor}
          readOnly={noteTarget.readOnly}
          playbackSeconds={
            noteTarget.trackId !== undefined && playerState.currentTrack?.id === noteTarget.trackId ? playerState.currentTime : null
          }
          onSave={saveNote}
          onClose={() => setNoteTarget(null)}
          onOpenFullReview={() => {
            const target = noteTarget;
            setNoteTarget(null);
            if (target.trackId !== undefined) {
              const track = allLibraryTracks.find(x => x.id === target.trackId);
              if (track) setReviewTrackTarget(track);
            } else if (target.nodeId) {
              const node = findNodeById(tree, target.nodeId);
              if (node) setReviewNodeTarget(node);
            }
          }}
        />
      )}

      {/* Rate Mode: Track Quick Review & Timestamped Notes Modal */}
      {/* Track review (V): Index › Review "…" */}
      <AsIndexSubpage
        id="review-track"
        open={latestReviewTrack !== null}
        title={latestReviewTrack ? `Review “${latestReviewTrack.t}”` : 'Review'}
        onClose={() => setReviewTrackTarget(null)}
      >
        <TrackReviewModal
          track={latestReviewTrack}
          isOpen={latestReviewTrack !== null}
          onClose={() => setReviewTrackTarget(null)}
          onUpdated={() => loadTree(activeNodeId || undefined)}
          scale={appSettings.rateScale}
          signedIn={authAuthenticated}
          availableTags={usedReviewTags}
          readOnly={
            isRecentlyPlayedNodeId(latestReviewTrack?.node_id) ||
            isRecentlyPlayedNodeId(activeNode?.id) ||
            Boolean(latestReviewTrack?.node_id?.startsWith('discover:')) ||
            (latestReviewTrack?.id !== undefined && latestReviewTrack.id < 0)
          }
          currentPlaybackSeconds={
            playerState.currentTrack?.id === latestReviewTrack?.id ? playerState.currentTime : null
          }
        />
      </AsIndexSubpage>


      {/* Command Palette */}
      <CommandPaletteModal
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        allTreeNodes={tree}
        onSelectNode={node => selectNode(node, true, { exitProfileMode: true })}
        onSelectLibraryTrack={(track, node) => {
          selectNode(node, true, { exitProfileMode: true });
          setSelectedTrackIds(new Set([track.id]));
        }}
        onSelectDiscoverItem={handleSelectDiscoverItem}
        deezerSession={deezerSession}
        onLinkArl={handleLinkArl}
        onUnlinkDeezer={handleUnlinkDeezer}
        initialMode={commandPaletteInitialMode}
        profileAccent={profileAccentColor}
        disableDiscovery={appSettings.disableDiscovery}
        rateModeEnabled={appSettings.rateModeEnabled}
        onToggleRateMode={() => handleUpdateAppSetting('rateModeEnabled', !appSettings.rateModeEnabled)}
        onOpenProfile={authAuthenticated ? () => navigateToProfile() : undefined}
        onOpenMedia={() => navigateToMedia()}
        onOpenLive={q => (q ? openLive({ q }) : navigateToLive())}
        onTriggerDidYouKnow={() => triggerDidYouKnow({ openDrawer: false })}
        onOpenNodeInNewTab={appSettings.disableWorkspaces ? undefined : (node, switchTo) => openInNewWorkspace(node, switchTo)}
        onOpenProfileInNewTab={appSettings.disableWorkspaces ? undefined : (username, switchTo) => openProfileInNewTab(username, switchTo)}
      />


      <AsIndexSubpage
        id="new-folder"
        open={newContainerOpen}
        title="New folder"
        onClose={() => {
          setNewContainerOpen(false);
          setNewContainerInitialCategory(undefined);
        }}
      >
        <NewContainerModal
          isOpen={newContainerOpen}
          onClose={() => {
            setNewContainerOpen(false);
            setNewContainerInitialCategory(undefined);
          }}
          currentNode={isProfileNode(activeNode?.id) || (activeNode && isSystemNode(activeNode.id)) ? null : (activeNode ?? null)}
          allTreeNodes={tree}
          availableCategories={allAvailableCategories}
          initialCategory={newContainerInitialCategory}
          onCreated={newNodeId => {
            loadTree(isProfileNode(activeNode?.id) ? activeNode?.id : newNodeId);
            setNewContainerInitialCategory(undefined);
          }}
        />
      </AsIndexSubpage>

      {/* New Track Modal */}
      <AsIndexSubpage
        id="add-track"
        open={newTrackOpen}
        title={(() => {
          const dest = newTrackTargetNode || (isProfileNode(activeNode?.id) ? null : activeNode);
          return dest ? `Add track to “${dest.name}”` : 'Add track';
        })()}
        onClose={() => {
          setNewTrackOpen(false);
          setNewTrackTargetNode(null);
        }}
      >
        <NewTrackModal
          isOpen={newTrackOpen}
          onClose={() => {
            setNewTrackOpen(false);
            setNewTrackTargetNode(null);
          }}
          currentNode={newTrackTargetNode || (isProfileNode(activeNode?.id) ? null : (activeNode ?? null))}
          onCreated={() => {
            const destName = (newTrackTargetNode || activeNode)?.name;
            setNewTrackTargetNode(null);
            loadTree(activeNodeId);
            if (destName) showToast(`Added track to "${destName}"`);
          }}
        />
      </AsIndexSubpage>

      {/* Batch Move Tracks Modal */}
      <AsIndexSubpage
        id="move-tracks"
        open={moveTracksOpen}
        title={`Move ${selectedTrackIds.size} track${selectedTrackIds.size === 1 ? '' : 's'}`}
        onClose={() => setMoveTracksOpen(false)}
      >
        <MoveTracksModal
          isOpen={moveTracksOpen}
          onClose={() => setMoveTracksOpen(false)}
          selectedTrackIds={Array.from(selectedTrackIds)}
          allTreeNodes={tree}
          onMoved={() => {
            setSelectedTrackIds(new Set());
            loadTree(activeNodeId);
          }}
        />
      </AsIndexSubpage>

      {/* Edit Container Modal */}
      {(() => {
        const node = crateInfo ? findNodeById(tree, crateInfo.nodeId) : null;
        if (!crateInfo || !node) return null;
        return (
          <CrateInfoPopover
            node={node}
            anchor={crateInfo.anchor}
            location={(findNodePath(tree, node.id) || []).slice(0, -1).map(p => p.name)}
            canPin={tree.some(n => n.id === node.id)}
            isPinned={pinnedCrateIds.includes(node.id)}
            onClose={closeCrateInfo}
            onTogglePin={() => {
              togglePinCrate(node.id);
              closeCrateInfo();
            }}
            onEdit={() => {
              closeCrateInfo();
              setNodeToEdit(node);
              setNodeEditOpen(true);
            }}
          />
        );
      })()}

      <AsIndexSubpage
        id="edit-folder"
        open={nodeEditOpen}
        title={(() => {
          const n = nodeToEdit || (isProfileNode(activeNode?.id) ? null : activeNode);
          return n ? `Edit “${n.name}”` : 'Edit';
        })()}
        onClose={() => {
          setNodeEditOpen(false);
          setNodeToEdit(null);
        }}
      >
        <NodeEditModal
          node={nodeToEdit || (isProfileNode(activeNode?.id) ? null : activeNode) || null}
          isOpen={nodeEditOpen}
          onClose={() => {
            setNodeEditOpen(false);
            setNodeToEdit(null);
          }}
          allTreeNodes={tree}
          availableCategories={allAvailableCategories}
          onUpdated={newId => {
            setNodeToEdit(null);
            loadTree(isProfileNode(activeNode?.id) ? activeNode?.id : newId);
          }}
        />
      </AsIndexSubpage>

      {/* First visit, or signed out where an account is required */}
      {splash !== 'closed' && (
        <SplashScreen
          checking={splash === 'checking'}
          authRequired={authRequired}
          registrationOpen={registrationOpen}
          notice={splashNotice}
          onSignedIn={handleAuthChange}
          onClose={() => {
            rememberSplash();
            setSplash('closed');
            setSplashNotice('');
          }}
        />
      )}

      {/* Sign in / signed-in account */}
      {/* Signed out: Index › Account › Sign in. Where an account is required it stays a window you can't close. */}
      <AsIndexSubpage
        id="sign-in"
        open={authModalOpen && !authAuthenticated && !authRequired}
        title="Sign in"
        parent="account"
        onClose={() => {
          setAuthModalOpen(false);
          setAuthNotice('');
        }}
      >
        <AuthModal
          inline
          isOpen
          authRequired={false}
          registrationOpen={registrationOpen}
          notice={authNotice}
          onClose={() => {
            setAuthModalOpen(false);
            setAuthNotice('');
          }}
          onAuthSuccess={handleAuthChange}
        />
      </AsIndexSubpage>
      <AuthModal
        isOpen={authModalOpen && !authAuthenticated && authRequired}
        authRequired={authRequired}
        registrationOpen={registrationOpen}
        notice={authNotice}
        onClose={() => {
          setAuthModalOpen(false);
          setAuthNotice('');
        }}
        onAuthSuccess={handleAuthChange}
      />

      {/* Index › Account › Delete account (signed in only) */}
      <AsIndexSubpage
        id="delete-account"
        open={deleteAccountOpen && authAuthenticated && !!authUser}
        title="Delete account"
        parent="account"
        onClose={() => setDeleteAccountOpen(false)}
      >
        {authUser && (
          <DeleteAccountPage
            email={authUser.email}
            onCancel={() => setDeleteAccountOpen(false)}
            onDeleted={() => landSignedOut('Your account and everything in it have been deleted.')}
          />
        )}
      </AsIndexSubpage>

      {/* Backup / Restore Modal */}
      <AsIndexSubpage
        id="backup"
        open={backupOpen}
        title="Export and backup"
        parent="settings"
        onClose={() => {
          setBackupOpen(false);
          setSettingsSection('library');
        }}
      >
        <BackupModal isOpen={backupOpen} onClose={() => setBackupOpen(false)} onLibraryRestored={() => loadTree()} />
      </AsIndexSubpage>


      {/* Custom Right-Click Context Menu */}
      <ContextMenu
        onSendMusic={socialOn ? openSendDialog : undefined}
        state={contextMenu}
        onClose={() => setContextMenu(prev => ({ ...prev, isOpen: false }))}
        isDlinked={isDlinked}
        onPlayDeezerTrack={track => playerService.playTrack(track, undefined, deezerSession?.arl)}
        statusEnabled={statusEnabled}
        isAlbumCompleted={(artist, album) => isAlbumCompleted(artist, album, completedAlbumKeys)}
        onToggleAlbumCompleted={handleToggleAlbumCompleted}
        onBatchToggleAlbumsCompleted={handleBatchToggleAlbumsCompleted}
        isFolderCompletionEnabled={isNodeCompletionEnabled}
        onToggleFolderCompletion={handleToggleFolderCompletion}
        onInspectTrack={track => setActiveTrack(track)}
        onResolveIsrc={handleResolveIsrcAction}
        onBatchResolveIsrc={handleBatchResolveIsrcAction}
        onMoveTracks={ids => {
          if (ids.length > 0) setSelectedTrackIds(new Set(ids));
          setMoveTracksOpen(true);
        }}
        onDeleteTrack={handleDeleteTrackAction}
        onBatchDeleteTracks={handleBatchDeleteTracksAction}
        onSelectNode={node => selectNode(node)}
        onOpenInNewWorkspace={openInNewWorkspace}
        onSaveDiscoverToLibrary={handleSaveDiscoverToLibrary}
        onImportArtistDiscography={handleImportArtistDiscographyAction}
        onOpenArtistDiscover={name => void openArtistInDiscover(name)}
        onAddMusicToNode={node => {
          setSelectedNodeId(node.id);
          setSearchInitialQuery('');
          setSearchInitialTargetNodeId(node.id);
          setImportModalOpen(true);
        }}
        onAddTrackToNode={node => {
          setNewTrackTargetNode(node);
          setNewTrackOpen(true);
        }}
        onNewContainerInside={node => {
          setActiveNodeId(node.id);
          setNewContainerOpen(true);
        }}
        onEditNode={node => {
          setNodeToEdit(node);
          setNodeEditOpen(true);
        }}
        onDeleteNode={handleDeleteNodeAction}
        onBatchDeleteNodes={handleBatchDeleteNodesAction}
        onSetNodeCategory={handleSetNodeCategory}
        onBatchSetNodeCategory={handleBatchSetNodeCategory}
        availableCategories={allAvailableCategories}
        onRefreshArtwork={handleRefreshArtworkAction}
        onBatchRefreshArtwork={handleBatchRefreshArtworkAction}
        onResolveNodeIsrcs={handleResolveNodeIsrcsAction}
        onBatchResolveNodeIsrcs={handleBatchResolveNodeIsrcsAction}
        onSyncAlbumTracklist={handleSyncAlbumTracklist}
        onDeduplicateAlbum={handleDeduplicateAlbum}
        onOpenImport={() => {
          const target = selectedNode ? selectedNode.id : 'uncategorized';
          setSearchInitialQuery('');
          setSearchInitialTargetNodeId(target);
          setImportModalOpen(true);
        }}
        onOpenNewTrack={() => setNewTrackOpen(true)}
        onOpenNewContainer={() => setNewContainerOpen(true)}
        onOpenCommandPalette={() => {
          setCommandPaletteInitialMode('library');
          setCommandPaletteOpen(true);
        }}
        onRefreshLibrary={() => {
          loadTree(activeNodeId || undefined);
          showToast('Library refreshed');
        }}
        onOpenBackup={() => setBackupOpen(true)}
        onShowToast={showToast}
        clipboard={clipboard}
        onCopyItems={copySelectedItems}
        onPasteItems={pasteClipboard}
        onSyncDeezerRecentlyPlayed={handleSyncDeezerRecentlyPlayed}
        onShareItem={handleOpenShare}
        activeNodeId={activeNodeId}
        activeNode={activeNode}
        rateModeEnabled={appSettings.rateModeEnabled}
        rateScale={appSettings.rateScale}
        onRateTrack={handleRateTrack}
        onBatchRateTracks={handleBatchRateTracks}
        onToggleTrackStandout={handleToggleTrackStandout}
        onBatchSetTracksStandout={handleBatchSetTracksStandout}
        onOpenTrackReview={(t) => setReviewTrackTarget(t)}
        onOpenNodeReview={(n) => setReviewNodeTarget(n)}
        onCopyNodeReviewMarkdown={handleCopyNodeReviewMarkdown}
      />

      {/* 1. Detached-but-Connected Floating Library Window (When libDockSide === 'floating') */}
      {isLibWindowOpen && (
        <div
          ref={dropdownContainerRef}
          className={`detached-library-window ${isInteracting ? 'is-interacting' : ''} ${isMenuPinned ? 'is-pinned' : ''} ${libShaded ? 'is-shaded' : ''}`}
          role="region"
          aria-label="Library Navigation Window"
          style={{
            position: 'fixed',
            width: `${libWidth}px`,
            // Rolled up, only the header shows; the anchored edge stays put
            height: `${libShaded ? libShadeHeight : libAt.height}px`,
            left: `${libAt.x}px`,
            // Anchored by the edge that stays put, so height changes animate the right way
            ...(libAt.side === 'above'
              ? { top: 'auto', bottom: `${windowSize.h - libAt.y - libAt.height}px` }
              : { top: `${libAt.y}px`, bottom: 'auto' }),
            right: 'auto',
            zIndex: 1100,
          }}
        >
          {renderLibraryDrawerPanel(false)}

          {/* Corner Vertical Resize Handles (an attached window only resizes at its free edge) */}
          {(
            [
              ['top-left', 'tl', 'below'],
              ['top-right', 'tr', 'below'],
              ['bottom-left', 'bl', 'above'],
              ['bottom-right', 'br', 'above'],
            ] as const
          )
            .filter(([, , anchoredSide]) => !libShaded && libAt.side !== anchoredSide)
            .map(([corner, short]) => (
              <div
                key={corner}
                className={`drawer-corner-resize drawer-corner-${short}`}
                onMouseDown={e => handleLibResizeStart(e, corner)}
                title="Drag vertically to resize"
              />
            ))}
        </div>
      )}

      {/* 1b. The Index window: always there, pinned off the dock; folded into its dock button until used */}
      <div
        ref={indexWindowRef}
        aria-hidden={indexMode === 'collapsed'}
        inert={indexMode === 'collapsed' ? true : undefined}
        className={`detached-library-window index-window is-${indexMode} ${indexShaded && !isIndexSidebar ? 'is-shaded' : ''} ${isIndexSidebar ? `is-sidebar dock-${indexSide} ${isInteracting ? 'is-interacting' : ''}` : ''}`}
        role="region"
        aria-label="Index"
        style={{
          position: 'fixed',
          // Sidebar drawers: full height at its edge, over the spacer that pushes the page
          ...(isIndexSidebar
            ? {
                width: `${indexSideWidth}px`,
                height: `${windowSize.h}px`,
                maxHeight: 'none',
                left: `${indexSide === 'left' ? 0 : windowSize.w - indexSideWidth}px`,
                top: 0,
              }
            : {
                width: `${INDEX_WIDTH}px`,
                maxHeight: `${Math.max(120, windowSize.h - indexAt.y - EDGE)}px`,
                left: `${indexAt.x}px`,
                top: `${indexAt.y}px`,
              }),
          bottom: 'auto',
          right: 'auto',
          // Over drawers and overlays while it shows a former modal or Share (a confirm or Share from the track inspector)
          zIndex: (indexSubpages.stack.length && indexPage === 'tool') || indexPage === 'share' ? 10060 : 1100,
        }}
      >
        {renderIndexDrawerPanel()}
        {isIndexSidebar && (
          <div
            className={`sidebar-dock-resize-handle ${indexSide === 'left' ? 'handle-right' : 'handle-left'} ${isResizingIndexRef.current ? 'is-resizing' : ''}`}
            onMouseDown={handleIndexSidebarResizeStart}
            title="Drag horizontally to resize sidebar"
          />
        )}
      </div>

      {/* Snap Ghost Indicators */}
      {snapGhostSide === 'left' && <div className="lib-dock-snap-indicator snap-left" />}
      {snapGhostSide === 'right' && <div className="lib-dock-snap-indicator snap-right" />}

      {/* 2. Movable Workspace Dock: floating, or docked as a bar above the list */}
      <div ref={setWsFloatAnchor} style={{ display: 'contents' }} />
      {portalWhen(wsBarHost, (
      <div
        className={isWsBar ? 'workspace-bar' : `floating-workspaces-container bottom-left ${wsDrawerPosition ? 'is-moved' : ''}`}
        ref={setWorkspacesDock}
        role="region"
        aria-label="Workspaces Drawer"
        style={
          isWsBar
            ? undefined
            : {
                position: 'fixed',
                left: `${dockAt.x}px`,
                ...(wsDrawerPosition ? { top: `${dockAt.y}px`, bottom: 'auto', right: 'auto' } : {}),
                // Over the top bar (1050) once moved. Its popups and the action bar have to clear the
                // library drawer (1100)
                ...(hasSelectionActions || workspacePickerOpen
                  ? { zIndex: SELECTION_ACTIONS_Z }
                  : wsDrawerPosition
                    ? { zIndex: 1050 }
                    : {}),
              }
        }
      >
        <div
          className={`floating-workspaces-dock-wrapper ${isInteractingWs ? 'is-interacting' : ''}`}
          style={{
            maxWidth: isWsBar ? undefined : wsMaxWidth,
          }}
          onMouseDown={e => {
            const target = e.target as HTMLElement;
            if (
              target.closest('button') ||
              target.closest('.workspace-chip') ||
              target.closest('.workspace-picker-popover') ||
              target.closest('.selection-popup-bar') ||
              target.closest('.drawer-rate-split')
            ) {
              return;
            }
            handleWsDragStart(e);
          }}
          onDragOver={handleWorkspaceTrayDragOver}
          onDragLeave={handleWorkspaceTrayDragLeave}
          onDrop={handleWorkspaceTrayDrop}
          title={
            isWsBar
              ? 'Drag away from the list to float'
              : 'Drag to move · Drop above the list to dock as a bar'
          }
        >
          {/* Floating: a blurred backdrop taken from the artwork / colors of what is on screen */}
          {!isWsBar && ambientStyle && (
            <div className="ws-dock-ambient" aria-hidden="true">
              <div key={ambientStyle.key} className="ws-dock-ambient-art" style={ambientStyle.style} />
            </div>
          )}
          {/* Attached & Connected Control Drawer (Selection Actions) */}
          {hasSelectionActions && portalWhen(isWsBar ? document.body : null, (
            <div
              ref={actionsSizeRef}
              className={`selection-popup-bar ${isWsBar ? 'is-detached' : `open-${actionsAt.side}`}`}
              style={
                isWsBar
                  ? { zIndex: SELECTION_ACTIONS_Z, left: actionsAt.x, maxWidth: drawerArea.right - drawerArea.left - 20 }
                  : {
                      left: actionsAt.x - dockAt.x - 1,
                      maxWidth: drawerArea.right - drawerArea.left - 20,
                    }
              }
              role="region"
              aria-label="Selection actions"
              onMouseDown={e => e.stopPropagation()}
            >
              {/* Action Buttons */}
              <div className="selection-popup-actions">
                {/* Track-specific actions */}
                {selectedTrackIds.size > 0 && (
                  <>
                    {!isRecentlyPlayedNodeId(activeNode?.id) && appSettings.rateModeEnabled && (
                      <>
                        <button
                          type="button"
                          className="selection-action-btn"
                          onClick={() => {
                            if (selectedTrackIds.size === 1 && firstSelectedTrack) {
                              handleToggleTrackStandout(firstSelectedTrack);
                            } else {
                              const allStandouts = Array.from(selectedTrackIds).every(
                                id => activeFlatTracks.find(t => t.id === id)?.is_pick
                              );
                              handleBatchSetTracksStandout(Array.from(selectedTrackIds), !allStandouts);
                            }
                          }}
                          title="Toggle Standout (F)"
                        >
                          <Flame size={13} style={{ color: '#fb923c' }} />
                          <span>Standout</span>
                          <kbd className="selection-kbd">F</kbd>
                        </button>

                        {selectedTrackIds.size === 1 && firstSelectedTrack && (
                          <button
                            type="button"
                            className="selection-action-btn"
                            onClick={() => setReviewTrackTarget(firstSelectedTrack)}
                            title="Rate & add review note (V)"
                          >
                            <Star size={13} style={{ color: '#fbbf24' }} />
                            <span>Review</span>
                            <kbd className="selection-kbd">V</kbd>
                          </button>
                        )}
                      </>
                    )}

                    {!isRecentlyPlayedNodeId(activeNode?.id) && (
                      <button
                        type="button"
                        className="selection-action-btn"
                        onClick={() => setMoveTracksOpen(true)}
                        title="Move selected tracks (M)"
                      >
                        <FolderInput size={13} />
                        <span>Move</span>
                        <kbd className="selection-kbd">M</kbd>
                      </button>
                    )}

                    <button
                      type="button"
                      className="selection-action-btn"
                      onClick={() => copySelectedItems('copy')}
                      title={mod('Copy tracks to clipboard (⌘C)')}
                    >
                      <Copy size={13} />
                      <span>Copy</span>
                      <kbd className="selection-kbd">{mod('⌘C')}</kbd>
                    </button>

                    {selectedTrackIds.size === 1 && firstSelectedTrack && (
                      <button
                        type="button"
                        className="selection-action-btn"
                        onClick={() => handleOpenShareTrack(firstSelectedTrack)}
                        title="Share track"
                      >
                        <Share2 size={13} />
                        <span>Share</span>
                      </button>
                    )}

                    {!isRecentlyPlayedNodeId(activeNode?.id) && (
                      <button
                        type="button"
                        className="selection-action-btn"
                        onClick={() => {
                          if (selectedTrackIds.size === 1 && firstSelectedTrack) {
                            handleResolveIsrcAction(firstSelectedTrack);
                          } else {
                            handleBatchResolveIsrcAction();
                          }
                        }}
                        title="Resolve ISRCs with Deezer/MusicBrainz (R)"
                      >
                        <Sparkles size={13} />
                        <span>ISRCs</span>
                        <kbd className="selection-kbd">R</kbd>
                      </button>
                    )}

                    {!isRecentlyPlayedNodeId(activeNode?.id) && (
                      <button
                        type="button"
                        className="selection-action-btn is-danger"
                        onClick={() => {
                          if (selectedTrackIds.size === 1 && firstSelectedTrack) {
                            handleDeleteTrackAction(firstSelectedTrack);
                          } else {
                            handleBatchDeleteTracksAction();
                          }
                        }}
                        title="Delete selected tracks (Backspace / ⌦)"
                      >
                        <Trash2 size={13} />
                        <span>Delete</span>
                        <kbd className="selection-kbd">⌫</kbd>
                      </button>
                    )}
                  </>
                )}

                {/* Container-specific actions */}
                {selectedNodeIds.size > 0 && (
                  <>
                    {selectedNode && (
                      <button
                        type="button"
                        className="selection-action-btn"
                        onClick={() => selectNode(selectedNode)}
                        title="Open container (Enter)"
                      >
                        <Folder size={13} />
                        <span>Open</span>
                        <kbd className="selection-kbd">↵</kbd>
                      </button>
                    )}

                    {selectedNode && (
                      <button
                        type="button"
                        className="selection-action-btn"
                        onClick={() => openInNewWorkspace(selectedNode)}
                        title={mod('Open in new workspace tab (⌘↵)')}
                      >
                        <Layers size={13} />
                        <span>New Tab</span>
                      </button>
                    )}

                    {selectedNode && selectedNode.type === 'Album' && isNodeCompletionEnabled(selectedNode.id) && (
                      <button
                        type="button"
                        className="selection-action-btn"
                        onClick={() => {
                          const artist = selectedNode.tracks?.[0]?.a || (activeNode?.type === 'Artist' ? activeNode.name : '');
                          const completed = isAlbumCompleted(artist, selectedNode.name, completedAlbumKeys);
                          handleToggleAlbumCompleted(artist, selectedNode.name, !completed);
                        }}
                        title="Toggle album completed status (C)"
                      >
                        <CheckCircle2 size={13} />
                        <span>Status</span>
                        <kbd className="selection-kbd">C</kbd>
                      </button>
                    )}

                    {selectedNode && !isRecentlyPlayedNodeId(selectedNode.id) && (
                      <button
                        type="button"
                        className="selection-action-btn"
                        onClick={() => {
                          setNodeToEdit(selectedNode);
                          setNodeEditOpen(true);
                        }}
                        title="Rename / Edit container (E)"
                      >
                        <Edit3 size={13} />
                        <span>Rename</span>
                        <kbd className="selection-kbd">E</kbd>
                      </button>
                    )}

                    <button
                      type="button"
                      className="selection-action-btn"
                      onClick={() => copySelectedItems('copy')}
                      title={mod('Copy container (⌘C)')}
                    >
                      <Copy size={13} />
                      <span>Copy</span>
                      <kbd className="selection-kbd">{mod('⌘C')}</kbd>
                    </button>

                    {(!selectedNode || !isRecentlyPlayedNodeId(selectedNode.id)) && !Array.from(selectedNodeIds).some(id => isRecentlyPlayedNodeId(id)) && (
                      <button
                        type="button"
                        className="selection-action-btn is-danger"
                        onClick={() => {
                          const nodesToDelete = allContainers.filter(n => selectedNodeIds.has(n.id) && !isRecentlyPlayedNodeId(n.id));
                          if (nodesToDelete.length === 1 && nodesToDelete[0]) {
                            handleDeleteNodeAction(nodesToDelete[0]);
                          } else if (nodesToDelete.length > 1) {
                            handleBatchDeleteNodesAction(nodesToDelete);
                          }
                        }}
                        title="Delete container(s) (Backspace / ⌦)"
                      >
                        <Trash2 size={13} />
                        <span>Delete</span>
                        <kbd className="selection-kbd">⌫</kbd>
                      </button>
                    )}
                  </>
                )}
              </div>

              <div className="selection-popup-divider" />

              {/* 4. Dismiss / Clear Selection */}
              <button
                type="button"
                className="selection-dismiss-btn"
                onClick={() => {
                  setSelectedTrackIds(new Set());
                  setSelectedNodeIds(new Set());
                  setSelectMultipleMode(false);
                }}
                title="Deselect all (Esc)"
              >
                <X size={14} />
              </button>
            </div>
          ))}

          {/* Library button (same icon as the breadcrumb): only once the library is detached from the Index */}
          {libraryDetached && (
            <button
              type="button"
              className={`drawer-crumb-btn drawer-lib-btn ${treeDropdownOpen ? 'active' : ''}`}
              onClick={() => {
                if (!treeDropdownOpen) {
                  setLibShaded(false);
                  setTreeDropdownOpen(true);
                } else if (libShaded) {
                  setLibShaded(false);
                } else {
                  setTreeDropdownOpen(false);
                }
              }}
              title="Browse Library Crates (.. / /)"
              aria-label="Browse Library Crates"
            >
              <Library size={13} strokeWidth={2.2} />
            </button>
          )}

          {/* Index: the library (unless detached), tools & things to explore. Hover peeks, click opens. */}
          <button
            type="button"
            className={`drawer-crumb-btn drawer-index-btn ${indexMode === 'open' ? 'is-open' : ''}`}
            onClick={() => (indexModeRef.current === 'open' ? collapseIndex() : openIndex())}
            title={libraryDetached ? 'Index: tools & things to explore' : 'Index: library, tools & things to explore (.. / / for the library)'}
            aria-label="Index"
            aria-expanded={indexMode !== 'collapsed'}
          >
            <Compass size={13} strokeWidth={2.2} />
            <UnreadBadge />
          </button>

          {/* Live: concerts and festivals, a page of its own */}
          <button
            type="button"
            className={`drawer-crumb-btn drawer-index-btn drawer-live-btn ${livePage ? 'is-open' : ''}`}
            onClick={e => (e.metaKey || e.ctrlKey ? openPageInNewTab(livePageId('home'), { switchTo: e.shiftKey, label: 'Live' }) : navigateToLive())}
            title="Live: concerts and festivals"
            aria-label="Live"
            aria-current={livePage ? 'page' : undefined}
          >
            <Ticket size={13} strokeWidth={2.2} />
          </button>

          {/* Rate Mode Split Toggle + Settings Menu Arrow */}
          <RateModeMenu
            settings={{
              rateModeEnabled: appSettings.rateModeEnabled,
              rateScale: appSettings.rateScale,
              rateShowCriteria: appSettings.rateShowCriteria,
              rateAutoShowColumns: appSettings.rateAutoShowColumns,
            }}
            isOpen={rateMenuOpen}
            onToggleMenu={() => {
              setWorkspacePickerOpen(false);
              setRateMenuOpen(prev => !prev);
            }}
            onCloseMenu={() => setRateMenuOpen(false)}
            onToggleEnabled={() =>
              handleUpdateAppSetting('rateModeEnabled', !appSettings.rateModeEnabled)
            }
            onUpdateSetting={(k, v) => handleUpdateAppSetting(k, v)}
          />

          {!appSettings.disableWorkspaces && (
            <>
              <div className="drawer-dock-divider" />

          {/* Workspace tabs */}
          <div
            className={`footer-workspaces-dock ${isDockTrayDropTarget ? 'is-new-ws-drop-target' : ''}`}
            role="tablist"
            aria-label="Workspace tabs"
            onDragOver={handleWorkspaceTrayDragOver}
            onDragLeave={handleWorkspaceTrayDragLeave}
            onDrop={handleWorkspaceTrayDrop}
            onContextMenu={e => {
              if ((e.target as HTMLElement).closest('.workspace-chip')) return;
              e.preventDefault();
              setTabMenu({ x: e.clientX, y: e.clientY, wsId: null });
            }}
            onDoubleClick={e => {
              // Double-click the empty strip for a new tab, as in a browser
              if ((e.target as HTMLElement).closest('.workspace-chip')) return;
              setRateMenuOpen(false);
              setWorkspacePickerSearch('');
              setWorkspacePickerOpen(true);
            }}
            onWheel={e => {
              // Scroll a crowded strip sideways with the wheel
              const el = e.currentTarget;
              if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
            }}
          >
            {workspaces.map((ws, wsIdx) => {
              const d = describeTab(ws);
              const isActive = ws.id === activeWorkspaceId;
              const isTarget = isWorkspaceDropTarget === ws.id;
              const mark = tabDropMark?.wsId === ws.id ? tabDropMark.side : null;
              const shortcut = wsIdx < 8 ? `${ALT}${wsIdx + 1}` : wsIdx === workspaces.length - 1 ? `${ALT}9` : '';

              return (
                <div
                  key={ws.id}
                  className={`workspace-chip ${isActive ? 'active' : ''} ${isTarget ? 'is-drop-target' : ''} ${ws.pinned ? 'is-pinned' : ''} ${mark ? `is-drop-${mark}` : ''} ${tabMenu?.wsId === ws.id ? 'is-menu-open' : ''}`}
                  tabIndex={0}
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`${d.title} (${d.kind})`}
                  title={`${d.title}\n${ws.pinned ? 'Pinned · ' : ''}${d.kind}${shortcut ? ` · ${shortcut}` : ''}\nRight-click for tab options · middle-click to close`}
                  draggable
                  onDragStart={e => {
                    draggingTabIdRef.current = ws.id;
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('application/x-fmsort-tab', ws.id);
                  }}
                  onDragEnd={() => {
                    draggingTabIdRef.current = null;
                    setTabDropMark(null);
                  }}
                  onClick={() => switchWorkspace(ws.id)}
                  onContextMenu={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setTabMenu({ x: e.clientX, y: e.clientY, wsId: ws.id });
                  }}
                  onMouseDown={e => {
                    if (e.button === 1) e.preventDefault();
                  }}
                  onAuxClick={e => {
                    if (e.button === 1) {
                      e.preventDefault();
                      closeTabs([ws.id]);
                    }
                  }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      switchWorkspace(ws.id);
                    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                      e.preventDefault();
                      const step = e.key === 'ArrowRight' ? 1 : -1;
                      if (e.shiftKey) {
                        // ⇧← / ⇧→ moves the tab
                        moveTabBy(ws.id, step);
                        return;
                      }
                      const nextIdx = (wsIdx + step + workspaces.length) % workspaces.length;
                      const chips = workspacesDockRef.current?.querySelectorAll<HTMLElement>('.workspace-chip');
                      chips?.[nextIdx]?.focus();
                    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                      e.preventDefault();
                      const r = e.currentTarget.getBoundingClientRect();
                      setTabMenu({ x: r.left, y: r.bottom + 4, wsId: ws.id });
                    } else if (e.key === 'Delete' || e.key === 'Backspace' || e.key === 'w' || e.key === 'W') {
                      e.preventDefault();
                      closeTabs([ws.id]);
                    }
                  }}
                  onDragEnter={e => handleWorkspaceChipDragEnter(e, ws.id)}
                  onDragOver={e => handleWorkspaceChipDragOver(e, ws.id)}
                  onDragLeave={handleWorkspaceChipDragLeave}
                  onDrop={e => handleWorkspaceChipDrop(e, ws.id)}
                >
                  <div className="workspace-chip-icon">{renderTabIcon(ws)}</div>
                  {!ws.pinned && <span className="workspace-chip-title">{d.title}</span>}
                  {!ws.pinned && shortcut && isActive && <kbd className="header-kbd workspace-chip-kbd">{shortcut}</kbd>}
                  {!ws.pinned && workspaces.length > 1 && (
                    <button
                      type="button"
                      className="workspace-chip-close"
                      onClick={e => {
                        e.stopPropagation();
                        closeTabs([ws.id]);
                      }}
                      title={`Close tab (${ALT}W)`}
                      aria-label={`Close ${d.title}`}
                    >
                      ✕
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          {tabMenu &&
            (() => {
              const menu = tabMenuFor(tabMenu.wsId);
              return (
                <WorkspaceTabMenu
                  x={tabMenu.x}
                  y={tabMenu.y}
                  header={menu.header}
                  entries={menu.entries}
                  onClose={() => setTabMenu(null)}
                />
              );
            })()}

          {/* Add Workspace (+) Button & Popover */}
          <div
            className={`workspace-add-container ${isDockTrayDropTarget ? 'is-new-ws-drop-target' : ''}`}
            ref={workspaceAddContainerRef}
            onDragOver={handleWorkspaceTrayDragOver}
            onDragLeave={handleWorkspaceTrayDragLeave}
            onDrop={handleWorkspaceTrayDrop}
          >
            <button
              type="button"
              className={`workspace-add-btn ${workspacePickerOpen ? 'active' : ''}`}
              onClick={() => {
                setRateMenuOpen(false);
                setWorkspacePickerOpen(prev => !prev);
              }}
              title={`New tab (${ALT}T) · Drop items here to open them in new tabs`}
            >
              <Plus size={13} strokeWidth={2.4} />
            </button>

            {workspacePickerOpen && (
              <div
                className={`workspace-picker-popover studio-glass-picker ${pickerPosition.openBelow ? 'open-below' : 'open-above'}`}
                ref={workspacePickerRef}
                role="dialog"
                aria-label="Library & Workspace Selection"
                style={{
                  position: 'absolute',
                  ...(pickerPosition.openBelow
                    ? { top: 'calc(100% + 8px)', bottom: 'auto' }
                    : { bottom: 'calc(100% + 8px)', top: 'auto' }),
                  left: pickerPosition.offsetX,
                  right: 'auto',
                  width: pickerPosition.width,
                  maxHeight: pickerPosition.maxHeight,
                  zIndex: 1200,
                  pointerEvents: 'auto',
                }}
              >
                {/* Search Filter Bar (Matches Library Drawer CMD+K Box) */}
                <div className="workspace-picker-search-bar">
                  <div className="workspace-picker-search-box">
                    <Search size={12} className="drawer-cmdk-icon" />
                    <input
                      type="search"
                      className="workspace-picker-search-input"
                      placeholder="Open a tab: crates, folders, pages, closed tabs…"
                      value={workspacePickerSearch}
                      onChange={e => setWorkspacePickerSearch(e.target.value)}
                      onKeyDown={handlePickerKeyDown}
                      aria-label="Search pages to open in a tab"
                      autoFocus
                    />
                    {workspacePickerSearch ? (
                      <button
                        type="button"
                        className="workspace-picker-clear-search"
                        onClick={() => setWorkspacePickerSearch('')}
                        title="Clear filter"
                      >
                        <X size={11} />
                      </button>
                    ) : (
                      <kbd className="drawer-cmdk-kbd">ESC</kbd>
                    )}
                  </div>
                </div>

                {/* 3. Unified Directory Tree List (Inspired by Library Drawer) */}
                <div className="workspace-picker-tree-list custom-fmsort-scrollbar">
                {/* Open tabs, pages and recently closed tabs */}
                {(pickerTabRows.length > 0 || pickerPageRows.length > 0 || pickerClosedRows.length > 0 || (pickerQuery !== '' && filteredPickerNodes.length > 0)) && (
                  <>
                    {pickerTabRows.length > 0 && (
                      <>
                        {renderPickerSectionHead(
                          'Open tabs',
                          <span className="workspace-picker-section-count">{pickerTabRows.length}</span>
                        )}
                        {pickerTabRows.map(renderPickerTabRow)}
                      </>
                    )}
                    {pickerPageRows.length > 0 && (
                      <>
                        {renderPickerSectionHead('Pages')}
                        {pickerPageRows.map(page => {
                          const openWs = workspaces.find(w => w.nodeId === page.id);
                          return (
                            <div
                              key={`ws-pick-page-${page.id}`}
                              className={`workspace-picker-tree-item ${openWs ? 'is-open-ws' : ''}`}
                              title={page.sub}
                              {...pickerRowHandlers(page.onOpen)}
                            >
                              <span className="workspace-picker-row-icon">{page.icon}</span>
                              <span className="workspace-picker-item-name">{page.title}</span>
                              <div className="workspace-picker-item-meta">
                                {openWs && <span className="workspace-picker-open-badge">Open</span>}
                              </div>
                            </div>
                          );
                        })}
                      </>
                    )}
                    {pickerClosedRows.length > 0 && (
                      <>
                        {renderPickerSectionHead(
                          'Recently closed',
                          <button
                            type="button"
                            className="workspace-picker-section-action"
                            onClick={() => setClosedTabs([])}
                            title="Forget recently closed tabs"
                          >
                            Clear
                          </button>
                        )}
                        {pickerClosedRows.map(({ tab, index }) => {
                          const d = describeTab(tab);
                          return (
                            <div
                              key={`ws-pick-closed-${tab.id}-${index}`}
                              className="workspace-picker-tree-item is-closed-row"
                              title={`Reopen "${d.title}"`}
                              {...pickerRowHandlers(mode => {
                                if (mode === 'current') {
                                  openPageInCurrentTab(tab.nodeId);
                                  closeWorkspacePicker();
                                  return;
                                }
                                if (mode === 'background') {
                                  setClosedTabs(prev => prev.filter((_, i) => i !== index));
                                  setWorkspaces(prev => normalizeTabOrder([...prev, { ...tab, id: newWorkspaceId() }]));
                                  showToast(`Reopened "${d.title}" in a new tab`);
                                  return;
                                }
                                reopenClosedTab(index);
                                closeWorkspacePicker();
                              })}
                            >
                              <span className="workspace-picker-row-icon">{renderTabIcon(tab, 18)}</span>
                              <span className="workspace-picker-item-name">{d.title}</span>
                              <div className="workspace-picker-item-meta">
                                <span className="workspace-picker-type-badge">{d.kind.split(' · ')[0]}</span>
                                {index === 0 && <kbd className="workspace-picker-kbd">{ALT}⇧T</kbd>}
                              </div>
                            </div>
                          );
                        })}
                      </>
                    )}
                    {filteredPickerNodes.length > 0 && renderPickerSectionHead('Library')}
                  </>
                )}

                  {loading ? (
                    <div style={{ color: 'var(--mu)', padding: '20px 12px', fontSize: 12, textAlign: 'center' }}>
                      Loading library...
                    </div>
                  ) : filteredPickerNodes.length === 0 ? (
                    <div style={{ color: 'var(--mu)', padding: '14px 12px', fontSize: 12, textAlign: 'center' }}>
                      No matching crates or folders found
                    </div>
                  ) : !workspacePickerSearch.trim() ? (
                    <>
                      {systemNavNodes.length > 0 && (
                        <div className="drawer-system-section">
                          {systemNavNodes.map(n => renderPickerTreeNode(n, 0))}
                        </div>
                      )}
                      {pinnedNavNodes.length > 0 && (
                        <div className="drawer-pinned-section">
                          {pinnedNavNodes.map(n => renderPickerTreeNode(n, 0))}
                        </div>
                      )}
                      {pinnedNavNodes.length > 0 && (uncategorizedNavNodes.length > 0 || categorySections.length > 0) && (
                        <div className="drawer-section-divider" />
                      )}
                      {uncategorizedNavNodes.map(n => renderPickerTreeNode(n, 0))}
                      {/* Category sections */}
                      {categorySections.map(sec => (
                        <div key={`ws-cat-${sec.category}`} className="drawer-category-section">
                          <div
                            className="drawer-category-header"
                            onClick={() => {
                              setCollapsedCategories(prev => {
                                const next = { ...prev, [sec.category]: !prev[sec.category] };
                                try { localStorage.setItem('fmsort_collapsed_categories', JSON.stringify(next)); } catch {}
                                return next;
                              });
                            }}
                          >
                            <div className="drawer-category-title-wrap">
                              <span className={`drawer-category-chevron ${collapsedCategories[sec.category] ? 'collapsed' : ''}`}>
                                ▾
                              </span>
                              <span className="drawer-category-title">{sec.category}</span>
                              <span className="drawer-category-count">{sec.nodes.length}</span>
                            </div>
                          </div>
                          {!collapsedCategories[sec.category] && (
                            <div className="drawer-category-children">
                              {sec.nodes.length === 0 ? (
                                <div className="drawer-category-empty-hint">No crates in this category</div>
                              ) : (
                                sec.nodes.map(n => renderPickerTreeNode(n, 0))
                              )}
                            </div>
                          )}
                        </div>
                      ))}
                    </>
                  ) : (
                    filteredPickerNodes.map(n => renderPickerTreeNode(n, 0))
                  )}
                  {pickerQuery !== '' && (
                    <div
                      key="ws-pick-find-people"
                      className="workspace-picker-tree-item"
                      title={pickerFindPeopleRow.sub}
                      {...pickerRowHandlers(pickerFindPeopleRow.onOpen)}
                    >
                      <span className="workspace-picker-row-icon">{pickerFindPeopleRow.icon}</span>
                      <span className="workspace-picker-item-name">{pickerFindPeopleRow.title}</span>
                    </div>
                  )}
                </div>

                {/* Key legend */}
                <div className="workspace-picker-footer">
                  <span><kbd>↵</kbd>new tab</span>
                  <span><kbd>{mod('⌘')}↵</kbd>background</span>
                  <span><kbd>⇧↵</kbd>this tab</span>
                  <span><kbd>→</kbd>expand</span>
                </div>
              </div>
            )}
          </div>
        </>
      )}
        </div>
      </div>
      ))}

  {/* Root Portal Overlay Host (Toasts & Expandable Drawers, immune to parent transforms/backdrop-filter) */}
  {(() => {
    // Toasts sit bottom right: lift them over the dock / action bar when those reach that corner
    const toastLeft = drawerArea.right - 18 - 372 - GAP;
    const inCorner = (x: number, y: number, w: number) => x + w > toastLeft && y > windowSize.h - 240;
    const toastBottomInset = Math.max(
      0,
      !isWsBar && inCorner(dockAt.x, dockAt.y, dockSize.w) ? windowSize.h - dockAt.y : 0,
      hasSelectionActions && inCorner(actionsAt.x, actionsAt.y, actionsSize.w) ? windowSize.h - actionsAt.y : 0
    );
    const overlayInsets: OverlayViewportInsets = {
      ...sidebarInsets,
      bottom: toastBottomInset,
    };

    const overlayNotifications: OverlayNotificationItem[] = [];
    if (deezerSession?.expired && deezerSession.arl && arlExpiryDismissed !== deezerSession.arl) {
      const expiredArl = deezerSession.arl;
      overlayNotifications.push({
        id: 'deezer-arl-expired',
        kind: 'deezer-arl-expired',
        badge: 'Deezer',
        icon: <AlertTriangle size={12} />,
        title: 'Your Deezer ARL has expired',
        body: 'Full-length playback and Recently Played sync are paused. Paste a fresh ARL cookie to relink.',
        actions: [
          {
            id: 'deezer-relink',
            label: 'Relink',
            variant: 'primary',
            icon: <Link2 size={12} />,
            onClick: () => {
              setArlExpiryDismissed(expiredArl);
              openSettings('accounts');
            },
          },
        ],
        onDismiss: () => setArlExpiryDismissed(expiredArl),
      });
    }
    if (
      dykToastOpen &&
      !dykDrawerOpen &&
      appSettings.enableDidYouKnow &&
      // Wait until a library window that fills a phone screen is closed
      !(isLibWindowOpen && windowSize.w < NARROW_WIDTH) &&
      activeDykFact
    ) {
      overlayNotifications.push(
        createDidYouKnowNotification({
          fact: activeDykFact,
          loading: dykLoading,
          onExpand: () => {
            setDykToastOpen(false);
            setDykDrawerOpen(true);
          },
          onNext: () => triggerDidYouKnow({ openDrawer: false }),
          onDismiss: () => {
            setDykToastOpen(false);
            scheduleDyk(DYK_AFTER_DISMISS_MS);
          },
          onExpire: () => {
            setDykToastOpen(false);
            scheduleDyk(DYK_AFTER_EXPIRE_MS());
          },
        })
      );
    }

    return (
      <OverlayHost notifications={overlayNotifications} insets={overlayInsets}>
        {/* Index › Did you know */}
        <AsIndexSubpage
          id="did-you-know"
          open={dykDrawerOpen && activeDykFact !== null}
          title="Did you know"
          onClose={() => {
            setDykDrawerOpen(false);
            scheduleDyk(DYK_AFTER_READ_MS);
          }}
        >
          <DidYouKnowDrawer
            inline
            open={dykDrawerOpen}
            fact={activeDykFact}
            loading={dykLoading}
            insets={overlayInsets}
            locked={appSettings.lockFloatingElements}
            canGoBack={dykHistoryIdx > 0}
            canGoForward={dykHistoryIdx >= 0 && dykHistoryIdx < dykHistory.length - 1}
            historyPosition={
              dykHistory.length > 1 && dykHistoryIdx >= 0
                ? `${dykHistoryIdx + 1} / ${dykHistory.length}`
                : undefined
            }
            onClose={() => {
              setDykDrawerOpen(false);
              scheduleDyk(DYK_AFTER_READ_MS);
            }}
            onNext={() => triggerDidYouKnow({ openDrawer: true })}
            onBack={() =>
              setDykHistoryState(prev => ({
                ...prev,
                index: Math.max(0, prev.index - 1),
              }))
            }
            onForward={() =>
              setDykHistoryState(prev => ({
                ...prev,
                index: Math.min(prev.history.length - 1, prev.index + 1),
              }))
            }
            onOpenNode={nodeId => {
              const target = findNodeById(tree, nodeId);
              if (target) {
                selectNode(target, true, { exitProfileMode: true });
              }
            }}
            onOpenArtist={artistName => handleNavigateToArtist(artistName)}
            onOpenAlbum={(albumName, artistName) => handleNavigateToAlbum(albumName, artistName)}
            onPlaySample={track => playerService.playTrack(track, [track], deezerSession?.arl)}
          />
        </AsIndexSubpage>
      </OverlayHost>
    );
  })()}
</>
  );
};
