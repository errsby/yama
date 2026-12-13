import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { trackArtNeed, nodeArtNeed } from '../services/artHeal';
import type { Track, LibraryNode, ClipboardState, RateScale } from '../types';
import { SYSTEM_FOLDER_ID, isRecentlyPlayedNodeId, isReviewableNode } from '../types';
import { CoverArt } from './CoverArt';
import { playerService } from '../services/playerService';
import { SOURCE_LABELS } from '../services/playback/logic';
import { isLinked, offeredSources, usePlaybackSources } from '../services/playback/sources';
import { formatRatingShort, fromScaleValue } from '../ratingUtils';
import {
  computeManCode,
  type CuratorEntityType,
  type CuratorExternalIds,
} from '../services/curatorTypes';
import {
  Folder,
  Disc,
  User,
  ListMusic,
  Sparkles,
  Pencil,
  Trash2,
  Copy,
  Scissors,
  ClipboardPaste,
  ExternalLink,
  Plus,
  Command,
  RefreshCw,
  FolderInput,
  FileText,
  Check,
  Music,
  Layers,
  Image as ImageIcon,
  ChevronRight,
  CheckCircle2,
  RotateCcw,
  FolderPlus,
  SlidersHorizontal,
  ShieldCheck,
  Play,
  Compass,
  Share2,
  Clock,
  FolderTree,
  Star,
  Flame,
} from 'lucide-react';
import { Send as SendIcon } from 'lucide-react';
import type { ShareTarget } from './ShareModal';
import { promptDialog } from './AppDialog';
import { mod } from '../keyLabels';

const promptNewCategory = () =>
  promptDialog({
    title: 'New category',
    label: 'Category name',
    placeholder: 'e.g. Electronic, Favorites, To sort...',
    confirmLabel: 'Create and assign',
  });

export type ContextTarget =
  | { type: 'track'; track: Track; isMulti?: boolean; count?: number; selectedTracks?: Track[] }
  | { type: 'node'; node: LibraryNode; isMulti?: boolean; count?: number; selectedNodes?: LibraryNode[] }
  | { type: 'table'; activeNode: LibraryNode | null }
  | { type: 'sidebar' };

export interface ContextMenuState {
  isOpen: boolean;
  x: number;
  y: number;
  target: ContextTarget | null;
}

interface Props {
  state: ContextMenuState;
  onClose: () => void;
  // Track actions
  onPlayDeezerTrack?: (track: Track) => void;
  isDlinked?: boolean;
  onInspectTrack?: (track: Track) => void;
  onResolveIsrc?: (track: Track) => void;
  onBatchResolveIsrc?: (trackIds: number[]) => void;
  onMoveTracks?: (trackIds: number[]) => void;
  onDeleteTrack?: (track: Track) => void;
  onBatchDeleteTracks?: (trackIds: number[]) => void;
  // Node actions
  onSelectNode?: (node: LibraryNode) => void;
  onOpenInNewWorkspace?: (node: LibraryNode) => void;
  onSaveDiscoverToLibrary?: (node?: LibraryNode) => void;
  onImportArtistDiscography?: (nodes: LibraryNode[]) => void;
  /** Opens the artist's Discover page (found by name). */
  onOpenArtistDiscover?: (artistName: string) => void;
  /** "Send to…" a friend (signed in, social on). */
  onSendMusic?: (subject: { type: 'album' | 'artist' | 'track'; name: string; artist: string; album: string; cover: string; isrc?: string; mbid?: string }) => void;
  onAddMusicToNode?: (node: LibraryNode) => void;
  onAddTrackToNode?: (node: LibraryNode) => void;
  onNewContainerInside?: (node: LibraryNode, type: string) => void;
  onEditNode?: (node: LibraryNode) => void;
  onDeleteNode?: (node: LibraryNode) => void;
  onBatchDeleteNodes?: (nodes: LibraryNode[]) => void;
  onSetNodeCategory?: (node: LibraryNode, category: string | null) => void;
  onBatchSetNodeCategory?: (nodes: LibraryNode[], category: string | null) => void;
  availableCategories?: string[];
  onSyncDeezerRecentlyPlayed?: () => void;
  onRefreshArtwork?: (node: LibraryNode) => void;
  onBatchRefreshArtwork?: (nodes: LibraryNode[]) => void;
  onResolveNodeIsrcs?: (node: LibraryNode) => void;
  onBatchResolveNodeIsrcs?: (nodes: LibraryNode[]) => void;
  // Global actions
  onOpenImport?: () => void;
  onOpenTuneImport?: (node?: LibraryNode | null) => void;
  onOpenNewTrack?: () => void;
  onOpenNewContainer?: (type?: string) => void;
  onOpenCommandPalette?: () => void;
  onRefreshLibrary?: () => void;
  onOpenBackup?: () => void;
  onShowToast?: (message: string) => void;
  // Clipboard (Copy / Cut / Paste)
  clipboard?: ClipboardState | null;
  onCopyItems?: (
    operation: 'copy' | 'cut',
    specificTracks?: Track[],
    specificNode?: LibraryNode,
    specificNodes?: LibraryNode[]
  ) => void;
  onPasteItems?: (targetNodeId?: string) => void;
  // Status Tracking & Completion actions
  statusEnabled?: boolean;
  isAlbumCompleted?: (artist?: string, album?: string) => boolean;
  onToggleAlbumCompleted?: (artist?: string, album?: string, completed?: boolean) => void;
  onBatchToggleAlbumsCompleted?: (albums: { artist?: string; album: string }[], completed: boolean) => void;
  isItemCompleted?: (item: Track | LibraryNode) => boolean;
  onToggleItemCompleted?: (item: Track | LibraryNode, completed?: boolean) => void;
  onBatchToggleItemsCompleted?: (items: (Track | LibraryNode)[], completed: boolean) => void;
  isFolderCompletionEnabled?: (folderId: string) => boolean;
  onToggleFolderCompletion?: (folderId: string) => void;
  resolveCoverArt?: (item: Track | LibraryNode) => string | null | undefined;
  onShareItem?: (target: ShareTarget) => void;
  activeNodeId?: string | null;
  activeNode?: LibraryNode | null;
  onSyncAlbumTracklist?: (albumNodeId: string) => void;
  onDeduplicateAlbum?: (albumNodeId: string) => void;
  // Rate Mode actions
  rateModeEnabled?: boolean;
  rateScale?: RateScale;
  onRateTrack?: (track: Track, rating: number | null) => void;
  onBatchRateTracks?: (trackIds: number[], rating: number | null) => void;
  onToggleTrackStandout?: (track: Track) => void;
  onBatchSetTracksStandout?: (trackIds: number[], isStandout: boolean) => void;
  onOpenTrackReview?: (track: Track) => void;
  onOpenNodeReview?: (node: LibraryNode) => void;
  onCopyNodeReviewMarkdown?: (node: LibraryNode) => void;
}

export const ContextMenu: React.FC<Props> = ({
  state,
  onClose,
  onPlayDeezerTrack,
  isDlinked,
  onInspectTrack,
  onResolveIsrc,
  onBatchResolveIsrc,
  onMoveTracks,
  onDeleteTrack,
  onBatchDeleteTracks,
  onSelectNode,
  onOpenInNewWorkspace,
  onSaveDiscoverToLibrary,
  onImportArtistDiscography,
  onOpenArtistDiscover,
  onSendMusic,
  onAddMusicToNode,
  onAddTrackToNode,
  onNewContainerInside,
  onEditNode,
  onDeleteNode,
  onBatchDeleteNodes,
  onSetNodeCategory,
  onBatchSetNodeCategory,
  availableCategories,
  onSyncDeezerRecentlyPlayed,
  onRefreshArtwork,
  onBatchRefreshArtwork,
  onResolveNodeIsrcs,
  onBatchResolveNodeIsrcs,
  onOpenImport,
  onOpenTuneImport,
  onOpenNewTrack,
  onOpenNewContainer,
  onOpenCommandPalette,
  onRefreshLibrary,
  onShowToast,
  clipboard,
  onCopyItems,
  onPasteItems,
  statusEnabled,
  isAlbumCompleted,
  onToggleAlbumCompleted,
  onBatchToggleAlbumsCompleted,
  isItemCompleted,
  onToggleItemCompleted,
  onBatchToggleItemsCompleted,
  isFolderCompletionEnabled,
  onToggleFolderCompletion,
  resolveCoverArt,
  onShareItem,
  activeNodeId,
  activeNode,
  onSyncAlbumTracklist,
  onDeduplicateAlbum,
  rateModeEnabled = false,
  rateScale = '5stars',
  onRateTrack,
  onBatchRateTracks,
  onToggleTrackStandout,
  onBatchSetTracksStandout,
  onOpenTrackReview,
  onOpenNodeReview,
  onCopyNodeReviewMarkdown,
}) => {
  // Spotify / Apple Music you linked (nothing when Yama doesn't offer them)
  const playbackSources = usePlaybackSources();
  const menuRef = useRef<HTMLDivElement>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [submenuOpen, setSubmenuOpen] = useState<string | null>(null);
  const [opensLeft, setOpensLeft] = useState(false);
  const [opensUp, setOpensUp] = useState(false);

  // Position: forms with mouse cursor right at the corner of the menu
  const [position, setPosition] = useState<{ x: number; y: number }>(() => {
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const estW = 240;
    const estH = 340;
    const pad = 8;

    let x = state.x;
    let y = state.y;
    if (x + estW > winW - pad) x = Math.max(pad, state.x - estW);
    if (y + estH > winH - pad) y = Math.max(pad, state.y - estH);
    return { x: Math.round(x), y: Math.round(y) };
  });

  // Accurately position menu at cursor corner and respect window boundaries without overflowing
  useLayoutEffect(() => {
    if (!state.isOpen || !menuRef.current) return;

    const el = menuRef.current;
    const rect = el.getBoundingClientRect();
    const winW = window.innerWidth;
    const winH = window.innerHeight;
    const pad = 8;
    const menuW = rect.width || 240;
    const menuH = rect.height || 340;

    let x = state.x;
    let y = state.y;
    let flippedX = false;
    let flippedY = false;

    // Horizontal check: if menu would go off the right edge, flip to open left of mouse cursor
    if (x + menuW > winW - pad) {
      x = state.x - menuW;
      flippedX = true;
      if (x < pad) {
        x = winW - menuW - pad;
      }
    }

    // Vertical check: if menu would go off the bottom edge, flip to open upward from mouse cursor
    if (y + menuH > winH - pad) {
      y = state.y - menuH;
      flippedY = true;
      if (y < pad) {
        y = winH - menuH - pad;
      }
    }

    // Clamp strictly within screen boundaries
    x = Math.max(pad, Math.min(winW - menuW - pad, Math.round(x)));
    y = Math.max(pad, Math.min(winH - menuH - pad, Math.round(y)));

    setPosition({ x, y });
    setOpensLeft(flippedX || x + menuW + 240 > winW - pad);
    setOpensUp(flippedY || y + 260 > winH - pad);
  }, [state.isOpen, state.x, state.y, state.target]);

  // Click outside and keydown dismissal
  useEffect(() => {
    if (!state.isOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };

    const handleScroll = (e: Event) => {
      // Prevent scrolling inside submenus or menu containers from closing the context menu
      if (menuRef.current && (e.target instanceof Node) && menuRef.current.contains(e.target)) {
        return;
      }
      onClose();
    };

    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);

    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [state.isOpen, onClose]);

  if (!state.isOpen || !state.target) return null;

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(label);
    setTimeout(() => {
      setCopiedKey(null);
      onClose();
    }, 350);
  };

  const handleCopyMan = (
    entityType: CuratorEntityType,
    displayName: string,
    artistName = '',
    albumName = '',
    externalIds?: CuratorExternalIds
  ) => {
    const manCode = computeManCode(entityType, {
      name: displayName,
      title: displayName,
      artist: artistName,
      album: albumName,
    });
    navigator.clipboard.writeText(manCode);
    setCopiedKey('MAN');

    const payload = JSON.stringify({
      entityType,
      displayName,
      artistName,
      albumName,
      externalIds,
    });
    fetch('/api/curator/man/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    }).catch(() => {
      fetch('http://localhost:3002/api/curator/man/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      }).catch(() => {});
    });

    setTimeout(() => {
      setCopiedKey(null);
      onClose();
    }, 350);
  };

  const renderContent = () => {
    const target = state.target!;

    // =========================================================================
    // 1. Single Track or Multi-Track Selection
    // =========================================================================
    if (target.type === 'track') {
      const { track, isMulti, count, selectedTracks } = target;

      // Batch Track Selection
      if (isMulti && count && count > 1) {
        const isDiscoverBatch = Boolean(selectedTracks?.some(t => t.node_id?.startsWith('discover:') || t.id < 0));
        const isRecentlyPlayedBatch = Boolean(
          selectedTracks?.some(t => isRecentlyPlayedNodeId(t.node_id)) ||
          isRecentlyPlayedNodeId(activeNodeId)
        );
        const albumMap = new Map<string, { artist?: string; album: string }>();
        if (selectedTracks && !isDiscoverBatch) {
          selectedTracks.forEach(t => {
            if (t.al) {
              const key = `${(t.a || '').toLowerCase()}:::${t.al.toLowerCase()}`;
              if (!albumMap.has(key)) {
                albumMap.set(key, { artist: t.a, album: t.al });
              }
            }
          });
        }
        const distinctAlbums = Array.from(albumMap.values());

        return (
          <>
            <div className="ctx-header">
              <div className="ctx-header-icon">
                <Layers size={16} />
              </div>
              <div className="ctx-header-meta">
                <div className="ctx-header-title">{count} Tracks Selected</div>
                <div className="ctx-header-sub">
                  {isRecentlyPlayedBatch ? 'Recently Played (Read-Only)' : 'Batch Track Operations'}
                </div>
              </div>
            </div>

            <div className="ctx-divider" />

            {/* Batch Status Toggle for Tracks */}
            {!isDiscoverBatch && !isRecentlyPlayedBatch && (
              <>
                {rateModeEnabled && (
                  <>
                    <div
                      className="ctx-item ctx-submenu-trigger"
                      onMouseEnter={() => setSubmenuOpen('batch-rate')}
                      onMouseLeave={() => setSubmenuOpen(null)}
                    >
                      <Star size={14} style={{ color: '#fbbf24', fill: '#fbbf24' }} />
                      <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                        Rate {count} Tracks...
                      </span>
                      <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

                      {submenuOpen === 'batch-rate' && (
                        <div className="ctx-submenu">
                          {(rateScale === '5stars'
                            ? [5, 4.5, 4, 3.5, 3, 2, 1]
                            : rateScale === '10pt'
                              ? [10, 9, 8.5, 8, 7, 6, 5]
                              : [95, 90, 85, 80, 75, 70, 60]
                          ).map((val) => {
                            const canonical = fromScaleValue(val, rateScale);
                            return (
                              <button
                                key={val}
                                type="button"
                                className="ctx-item"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onClose();
                                  onBatchRateTracks?.(
                                    (selectedTracks || []).map((t) => t.id),
                                    canonical
                                  );
                                }}
                              >
                                <Star size={12} style={{ color: '#fbbf24', fill: '#fbbf24' }} />
                                <span className="ctx-item-label mono">
                                  {formatRatingShort(canonical, rateScale)}
                                </span>
                              </button>
                            );
                          })}
                          <div className="ctx-divider" />
                          <button
                            type="button"
                            className="ctx-item danger"
                            onClick={(e) => {
                              e.stopPropagation();
                              onClose();
                              onBatchRateTracks?.(
                                (selectedTracks || []).map((t) => t.id),
                                null
                              );
                            }}
                          >
                            <RotateCcw size={13} />
                            <span className="ctx-item-label">Clear Ratings</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        onClose();
                        onBatchSetTracksStandout?.(
                          (selectedTracks || []).map((t) => t.id),
                          true
                        );
                      }}
                    >
                      <Flame size={14} style={{ color: '#fb923c' }} />
                      <span className="ctx-item-label">Mark {count} as Standouts</span>
                      <span className="ctx-item-shortcut">F</span>
                    </button>

                    <div className="ctx-divider" />
                  </>
                )}

                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    if (onBatchToggleItemsCompleted && selectedTracks) {
                      onBatchToggleItemsCompleted(selectedTracks, true);
                    } else if (distinctAlbums.length > 0) {
                      onBatchToggleAlbumsCompleted?.(distinctAlbums, true);
                    }
                  }}
                >
                  <CheckCircle2 size={14} style={{ color: '#22c55e' }} />
                  <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                    Mark {count} Track{count > 1 ? 's' : ''} as Completed
                  </span>
                  <span className="ctx-item-shortcut">C</span>
                </button>

                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    if (onBatchToggleItemsCompleted && selectedTracks) {
                      onBatchToggleItemsCompleted(selectedTracks, false);
                    } else if (distinctAlbums.length > 0) {
                      onBatchToggleAlbumsCompleted?.(distinctAlbums, false);
                    }
                  }}
                >
                  <RotateCcw size={14} style={{ color: '#f59e0b' }} />
                  <span className="ctx-item-label">
                    Mark {count} Track{count > 1 ? 's' : ''} as Incomplete
                  </span>
                </button>

                <div className="ctx-divider" />
              </>
            )}

            {!isDiscoverBatch && !isRecentlyPlayedBatch && (
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onMoveTracks?.([]);
                }}
              >
                <FolderInput size={14} />
                <span className="ctx-item-label">Move Selected Tracks...</span>
                <span className="ctx-item-shortcut">M</span>
              </button>
            )}

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onCopyItems?.('copy', selectedTracks);
              }}
            >
              <Copy size={14} />
              <span className="ctx-item-label">Copy {count} Tracks</span>
              <span className="ctx-item-shortcut">{mod('⌘C')}</span>
            </button>

            {!isDiscoverBatch && !isRecentlyPlayedBatch && (
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onCopyItems?.('cut', selectedTracks);
                }}
              >
                <Scissors size={14} />
                <span className="ctx-item-label">Cut {count} Tracks</span>
                <span className="ctx-item-shortcut">{mod('⌘X')}</span>
              </button>
            )}

            {!isDiscoverBatch && !isRecentlyPlayedBatch && clipboard && (
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onPasteItems?.(selectedTracks?.[0]?.node_id);
                }}
              >
                <ClipboardPaste size={14} style={{ color: '#38bdf8' }} />
                <span className="ctx-item-label">Paste {clipboard.label}</span>
                <span className="ctx-item-shortcut">{mod('⌘V')}</span>
              </button>
            )}

            <div className="ctx-divider" />

            {!isDiscoverBatch && !isRecentlyPlayedBatch && (
              <>
                {/* Advanced Batch Tools */}
                <div
                  className="ctx-item ctx-submenu-trigger"
                  onMouseEnter={() => setSubmenuOpen('advanced')}
                  onMouseLeave={() => setSubmenuOpen(null)}
                >
                  <SlidersHorizontal size={14} style={{ color: '#a78bfa' }} />
                  <span className="ctx-item-label">Advanced Tools</span>
                  <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

                  {submenuOpen === 'advanced' && (
                    <div className="ctx-submenu">
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={e => {
                          e.stopPropagation();
                          onClose();
                          onBatchResolveIsrc?.([]);
                        }}
                      >
                        <Sparkles size={14} style={{ color: '#60a5fa' }} />
                        <span className="ctx-item-label">Resolve Missing ISRCs</span>
                        <span className="ctx-item-shortcut">R</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="ctx-divider" />

                <button
                  type="button"
                  className="ctx-item danger"
                  onClick={() => {
                    onClose();
                    onBatchDeleteTracks?.([]);
                  }}
                >
                  <Trash2 size={14} />
                  <span className="ctx-item-label">Delete {count} Tracks</span>
                  <span className="ctx-item-shortcut">⌫</span>
                </button>
              </>
            )}
          </>
        );
      }

      // Single Track
      const isDiscoverTrack = Boolean(track.node_id?.startsWith('discover:') || track.id < 0);
      const isRecentlyPlayedTrack = isRecentlyPlayedNodeId(track.node_id) || isRecentlyPlayedNodeId(activeNodeId);

      return (
        <>
          {(() => {
            const resolvedCover = track.cover_url || resolveCoverArt?.(track) || null;
            const isCompleted = isItemCompleted
              ? isItemCompleted(track)
              : (track.al ? isAlbumCompleted?.(track.a, track.al) : false) || false;

            return (
              <>
                <div className="ctx-header">
                  <CoverArt
                    id={track.id}
                    src={resolvedCover}
                    alt={track.t}
                    size={32}
                    type="album"
                    seed={track.al || track.t || track.a}
                    rounded={4}
                    heal={trackArtNeed(track)}
                  />
                  <div className="ctx-header-meta">
                    <div className="ctx-header-title">{track.t}</div>
                    <div className="ctx-header-sub">{track.a} {track.al ? `· ${track.al}` : ''}</div>
                  </div>
                </div>

                <div className="ctx-divider" />

                {/* Track Completion Toggle */}
                {!isDiscoverTrack && (
                  <>
                    {rateModeEnabled && !isRecentlyPlayedTrack && (
                      <>
                        <div
                          className="ctx-item ctx-submenu-trigger"
                          onMouseEnter={() => setSubmenuOpen('rate-track')}
                          onMouseLeave={() => setSubmenuOpen(null)}
                        >
                          <Star size={14} style={{ color: '#fbbf24', fill: '#fbbf24' }} />
                          <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                            {typeof track.rating === 'number'
                              ? `Rating: ${formatRatingShort(track.rating, rateScale)}`
                              : 'Rate Track...'}
                          </span>
                          <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

                          {submenuOpen === 'rate-track' && (
                            <div className="ctx-submenu">
                              {(rateScale === '5stars'
                                ? [5, 4.5, 4, 3.5, 3, 2.5, 2, 1]
                                : rateScale === '10pt'
                                  ? [10, 9.5, 9, 8.5, 8, 7.5, 7, 6, 5]
                                  : [95, 90, 85, 80, 75, 70, 60, 50]
                              ).map((val) => {
                                const canonical = fromScaleValue(val, rateScale);
                                return (
                                  <button
                                    key={val}
                                    type="button"
                                    className="ctx-item"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onClose();
                                      onRateTrack?.(track, canonical);
                                    }}
                                  >
                                    <Star size={12} style={{ color: '#fbbf24', fill: '#fbbf24' }} />
                                    <span className="ctx-item-label mono">
                                      {formatRatingShort(canonical, rateScale)}
                                    </span>
                                  </button>
                                );
                              })}
                              {typeof track.rating === 'number' && (
                                <>
                                  <div className="ctx-divider" />
                                  <button
                                    type="button"
                                    className="ctx-item danger"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onClose();
                                      onRateTrack?.(track, null);
                                    }}
                                  >
                                    <RotateCcw size={13} />
                                    <span className="ctx-item-label">Clear Rating</span>
                                    <span className="ctx-item-shortcut">0</span>
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          className="ctx-item"
                          onClick={() => {
                            onClose();
                            onToggleTrackStandout?.(track);
                          }}
                        >
                          <Flame
                            size={14}
                            style={{ color: track.is_pick ? '#fb923c' : '#71717a' }}
                            fill={track.is_pick ? 'currentColor' : 'none'}
                          />
                          <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                            {track.is_pick ? 'Remove Standout' : 'Mark as Standout'}
                          </span>
                          <span className="ctx-item-shortcut">F</span>
                        </button>

                        <button
                          type="button"
                          className="ctx-item"
                          onClick={() => {
                            onClose();
                            onOpenTrackReview?.(track);
                          }}
                        >
                          <FileText size={14} style={{ color: '#38bdf8' }} />
                          <span className="ctx-item-label">
                            {track.review_notes ? 'Edit Review Note & Tags...' : 'Add Review Note & Tags...'}
                          </span>
                          <span className="ctx-item-shortcut">V</span>
                        </button>

                        <div className="ctx-divider" />
                      </>
                    )}

                    <button
                      type="button"
                      className="ctx-item"
                      onClick={() => {
                        onClose();
                        if (onToggleItemCompleted) {
                          onToggleItemCompleted(track, !isCompleted);
                        } else if (track.al) {
                          onToggleAlbumCompleted?.(track.a, track.al, !isCompleted);
                        }
                      }}
                    >
                      {isCompleted ? (
                        <RotateCcw size={14} style={{ color: '#f59e0b' }} />
                      ) : (
                        <CheckCircle2 size={14} style={{ color: '#22c55e' }} />
                      )}
                      <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                        {isCompleted ? `Mark Incomplete` : `Mark Completed`}
                      </span>
                      <span className="ctx-item-shortcut">C</span>
                    </button>
                    <div className="ctx-divider" />
                  </>
                )}

                {/* Share Track to Platforms */}
                {onShareItem && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      onClose();
                      onShareItem({
                        type: 'track',
                        title: track.t,
                        artist: track.a,
                        album: track.al,
                        isrc: track.isrc,
                        mb: track.mb,
                        cover_url: resolvedCover || undefined,
                        year: track.y,
                      });
                    }}
                  >
                    <Share2 size={14} />
                    <span className="ctx-item-label">Share Track...</span>
                  </button>
                )}
              </>
            );
          })()}

          {/* Primary Track Actions */}
          {isDlinked && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onPlayDeezerTrack?.(track);
              }}
              style={{ color: '#34d399' }}
            >
              <Play size={14} fill="currentColor" />
              <span className="ctx-item-label">Play on Deezer</span>
            </button>
          )}
          {offeredSources(playbackSources)
              .filter(p => isLinked(p, playbackSources))
              .map(p => (
                <button
                  key={p}
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    void playerService.playTrack(track, undefined, undefined, { source: p });
                  }}
                >
                  <Play size={14} />
                  <span className="ctx-item-label">Play on {SOURCE_LABELS[p]}</span>
                </button>
              ))}

          {!isDiscoverTrack && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onInspectTrack?.(track);
              }}
            >
              <FileText size={14} />
              <span className="ctx-item-label">
                {isRecentlyPlayedTrack ? 'Inspect Metadata (Read-Only)' : 'Inspect & Edit Metadata'}
              </span>
              <span className="ctx-item-shortcut">Enter</span>
            </button>
          )}

          {onSendMusic && track.t && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onSendMusic({ type: 'track', name: track.t, artist: track.a, album: track.al, cover: track.cover_url || '', isrc: track.isrc, mbid: track.mb });
              }}
            >
              <SendIcon size={14} style={{ color: '#7dd3fc' }} />
              <span className="ctx-item-label">Send to…</span>
            </button>
          )}

          {!isDiscoverTrack && !isRecentlyPlayedTrack && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onMoveTracks?.([track.id]);
              }}
            >
              <FolderInput size={14} />
              <span className="ctx-item-label">Move Track...</span>
              <span className="ctx-item-shortcut">M</span>
            </button>
          )}

          <button
            type="button"
            className="ctx-item"
            onClick={() => {
              onClose();
              onCopyItems?.('copy', [track]);
            }}
          >
            <Copy size={14} />
            <span className="ctx-item-label">Copy Track</span>
            <span className="ctx-item-shortcut">{mod('⌘C')}</span>
          </button>

          {!isDiscoverTrack && !isRecentlyPlayedTrack && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onCopyItems?.('cut', [track]);
              }}
            >
              <Scissors size={14} />
              <span className="ctx-item-label">Cut Track</span>
              <span className="ctx-item-shortcut">{mod('⌘X')}</span>
            </button>
          )}

          {!isDiscoverTrack && !isRecentlyPlayedTrack && clipboard && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onPasteItems?.(track.node_id);
              }}
            >
              <ClipboardPaste size={14} style={{ color: '#38bdf8' }} />
              <span className="ctx-item-label">Paste {clipboard.label}</span>
              <span className="ctx-item-shortcut">{mod('⌘V')}</span>
            </button>
          )}

          <div className="ctx-divider" />

          {/* Advanced Metadata Tools Submenu */}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('advanced')}
            onMouseLeave={() => setSubmenuOpen(null)}
          >
            <SlidersHorizontal size={14} style={{ color: '#a78bfa' }} />
            <span className="ctx-item-label">Advanced Tools</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

            {submenuOpen === 'advanced' && (
              <div className="ctx-submenu">
                {!isDiscoverTrack && !isRecentlyPlayedTrack && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={e => {
                      e.stopPropagation();
                      onClose();
                      onResolveIsrc?.(track);
                    }}
                  >
                    <Sparkles size={14} style={{ color: '#60a5fa' }} />
                    <span className="ctx-item-label">Find Verified ISRC</span>
                    <span className="ctx-item-shortcut">R</span>
                  </button>
                )}

                {!isDiscoverTrack && !isRecentlyPlayedTrack && <div className="ctx-divider" />}

                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    handleCopyMan('track', track.t, track.a, track.al, {
                      isrc: track.isrc && track.isrc !== '—' ? track.isrc : undefined,
                      mbid: track.mb || undefined,
                    });
                  }}
                >
                  {copiedKey === 'MAN' ? <Check size={14} style={{ color: '#4ade80' }} /> : <Copy size={14} style={{ color: '#38bdf8' }} />}
                  <span className="ctx-item-label">Copy MAN</span>
                  <span className="ctx-item-shortcut" style={{ fontFamily: 'monospace' }}>
                    {computeManCode('track', { title: track.t, artist: track.a, album: track.al })}
                  </span>
                </button>

                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    handleCopy(`${track.a} - ${track.t}`, 'Track Name');
                  }}
                >
                  {copiedKey === 'Track Name' ? <Check size={14} style={{ color: '#4ade80' }} /> : <Copy size={14} />}
                  <span className="ctx-item-label">Copy "Artist - Title"</span>
                </button>

                {track.isrc && track.isrc !== '—' && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={e => {
                      e.stopPropagation();
                      handleCopy(track.isrc, 'ISRC');
                    }}
                  >
                    {copiedKey === 'ISRC' ? <Check size={14} style={{ color: '#4ade80' }} /> : <Copy size={14} />}
                    <span className="ctx-item-label">Copy ISRC ({track.isrc})</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Danger */}
          {!isDiscoverTrack && !isRecentlyPlayedTrack && (
            <>
              <div className="ctx-divider" />
              <button
                type="button"
                className="ctx-item danger"
                onClick={() => {
                  onClose();
                  onDeleteTrack?.(track);
                }}
              >
                <Trash2 size={14} />
                <span className="ctx-item-label">Delete Track</span>
                <span className="ctx-item-shortcut">⌫</span>
              </button>
            </>
          )}
        </>
      );
    }

    // =========================================================================
    // 2. Node (Folder, Album, Artist, Playlist) - Single or Multi-Selection
    // =========================================================================
    if (target.type === 'node') {
      const { node, isMulti, count = 1, selectedNodes = [node] } = target;
      const artistNodes = selectedNodes.filter(n => n.type === 'Artist');
      const artistCount = artistNodes.length;
      const albumNodes = selectedNodes.filter(n => n.type === 'Album');
      const albumCount = albumNodes.length;
      const folderNodes = selectedNodes.filter(n => n.type === 'Folder');
      const folderCount = folderNodes.length;

      // Multi-Container Selection Actions
      if (isMulti && count > 1) {
        const isDiscoverBatch = selectedNodes.some(n => n.id.startsWith('discover:'));

        return (
          <>
            <div className="ctx-header">
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 6,
                  background: 'rgba(99, 102, 241, 0.2)',
                  border: '1px solid rgba(99, 102, 241, 0.4)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#a5b4fc',
                  flexShrink: 0,
                }}
              >
                <Layers size={16} />
              </div>
              <div className="ctx-header-meta">
                <div className="ctx-header-title">{count} Containers Selected</div>
                <div className="ctx-header-sub" style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                  {albumCount > 0 && (
                    <span className="active-hero-badge" style={{ fontSize: 9, background: '#312e81', color: '#c7d2fe', border: '1px solid #4338ca' }}>
                      {albumCount} ALBUM{albumCount > 1 ? 'S' : ''}
                    </span>
                  )}
                  {artistCount > 0 && (
                    <span className="active-hero-badge" style={{ fontSize: 9, background: '#064e3b', color: '#a7f3d0', border: '1px solid #059669' }}>
                      {artistCount} ARTIST{artistCount > 1 ? 'S' : ''}
                    </span>
                  )}
                  {folderCount > 0 && (
                    <span className="active-hero-badge" style={{ fontSize: 9, background: '#78350f', color: '#fde68a', border: '1px solid #d97706' }}>
                      {folderCount} FOLDER{folderCount > 1 ? 'S' : ''}
                    </span>
                  )}
                  <span> · Batch actions</span>
                </div>
              </div>
            </div>

            <div className="ctx-divider" />

            {/* Discover batch save */}
            {isDiscoverBatch && (
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  selectedNodes.forEach(n => onSaveDiscoverToLibrary?.(n));
                }}
              >
                <Plus size={14} style={{ color: '#818cf8' }} />
                <span className="ctx-item-label" style={{ fontWeight: 500 }}>Save {count} Releases to Library</span>
              </button>
            )}

            {/* Batch Album Completion Status */}
            {!isDiscoverBatch && albumCount > 0 && (
              <>
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    if (onBatchToggleItemsCompleted) {
                      onBatchToggleItemsCompleted(albumNodes, true);
                    } else {
                      const albumsToMark = albumNodes.map(n => ({ artist: n.tracks?.[0]?.a, album: n.name }));
                      onBatchToggleAlbumsCompleted?.(albumsToMark, true);
                    }
                  }}
                >
                  <CheckCircle2 size={14} style={{ color: '#22c55e' }} />
                  <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                    Mark {albumCount} Album{albumCount > 1 ? 's' : ''} as Completed
                  </span>
                  <span className="ctx-item-shortcut">C</span>
                </button>
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    if (onBatchToggleItemsCompleted) {
                      onBatchToggleItemsCompleted(albumNodes, false);
                    } else {
                      const albumsToMark = albumNodes.map(n => ({ artist: n.tracks?.[0]?.a, album: n.name }));
                      onBatchToggleAlbumsCompleted?.(albumsToMark, false);
                    }
                  }}
                >
                  <RotateCcw size={14} style={{ color: '#f59e0b' }} />
                  <span className="ctx-item-label">
                    Mark {albumCount} Album{albumCount > 1 ? 's' : ''} as Incomplete
                  </span>
                </button>
                <div className="ctx-divider" />
              </>
            )}

            {/* Batch Artist Full Discography Import */}
            {!isDiscoverBatch && artistCount > 0 && (
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onImportArtistDiscography?.(artistNodes);
                }}
              >
                <Layers size={14} style={{ color: '#818cf8' }} />
                <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                  {artistCount === 1 ? 'Import Complete Discography' : `Import Complete Discographies (${artistCount} Artists)`}
                </span>
                <span className="ctx-item-shortcut">D</span>
              </button>
            )}

            {/* Batch Copy / Cut Containers */}
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onCopyItems?.('copy', undefined, undefined, selectedNodes);
              }}
            >
              <Copy size={14} />
              <span className="ctx-item-label">Copy {count} Containers</span>
              <span className="ctx-item-shortcut">{mod('⌘C')}</span>
            </button>

            {!isDiscoverBatch && (
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onCopyItems?.('cut', undefined, undefined, selectedNodes);
                }}
              >
                <Scissors size={14} />
                <span className="ctx-item-label">Cut {count} Containers</span>
                <span className="ctx-item-shortcut">{mod('⌘X')}</span>
              </button>
            )}

            {!isDiscoverBatch && (
              <div
                className="ctx-item ctx-submenu-trigger"
                onMouseEnter={() => setSubmenuOpen('advanced')}
                onMouseLeave={() => setSubmenuOpen(null)}
              >
                <SlidersHorizontal size={14} style={{ color: '#a78bfa' }} />
                <span className="ctx-item-label">Advanced Tools ({count})</span>
                <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

                {submenuOpen === 'advanced' && (
                  <div className="ctx-submenu">
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={e => {
                        e.stopPropagation();
                        onClose();
                        onBatchRefreshArtwork?.(selectedNodes);
                      }}
                    >
                      <ImageIcon size={14} />
                      <span className="ctx-item-label">Refresh Discogs Artwork</span>
                    </button>

                    <button
                      type="button"
                      className="ctx-item"
                      onClick={e => {
                        e.stopPropagation();
                        onClose();
                        onBatchResolveNodeIsrcs?.(selectedNodes);
                      }}
                    >
                      <Sparkles size={14} style={{ color: '#60a5fa' }} />
                      <span className="ctx-item-label">Resolve Missing ISRCs</span>
                      <span className="ctx-item-shortcut">R</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {!isDiscoverBatch && (
              <>
                <div className="ctx-divider" />

                {/* Batch Set Category */}
                <div
                  className={`ctx-submenu-trigger ${submenuOpen === 'batch-category' ? 'submenu-active' : ''}`}
                  onMouseEnter={() => setSubmenuOpen('batch-category')}
                  onMouseLeave={() => setSubmenuOpen(null)}
                >
                  <button type="button" className="ctx-item">
                    <FolderTree size={14} style={{ color: '#a78bfa' }} />
                    <span className="ctx-item-label">Set Category for {selectedNodes.length} Containers...</span>
                    <ChevronRight size={12} className="ctx-arrow" />
                  </button>

                  {submenuOpen === 'batch-category' && (
                    <div className="ctx-submenu">
                      {availableCategories && availableCategories.length > 0 && (
                        <>
                          {availableCategories.map(cat => (
                            <button
                              key={cat}
                              type="button"
                              className="ctx-item"
                              onClick={() => {
                                onClose();
                                onBatchSetNodeCategory?.(selectedNodes, cat);
                              }}
                            >
                              <span style={{ width: 13 }} />
                              <span className="ctx-item-label">{cat}</span>
                            </button>
                          ))}
                          <div className="ctx-divider" />
                        </>
                      )}
                      <button
                        type="button"
                        className="ctx-item"
                        onClick={async () => {
                          onClose();
                          const newCat = await promptNewCategory();
                          if (newCat) onBatchSetNodeCategory?.(selectedNodes, newCat);
                        }}
                      >
                        <Plus size={13} />
                        <span className="ctx-item-label">New Category...</span>
                      </button>
                      <button
                        type="button"
                        className="ctx-item danger"
                        onClick={() => {
                          onClose();
                          onBatchSetNodeCategory?.(selectedNodes, null);
                        }}
                      >
                        <Trash2 size={13} />
                        <span className="ctx-item-label">Clear Category</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Batch Delete Containers */}
                {selectedNodes.some(n => !isRecentlyPlayedNodeId(n.id) && n.id !== SYSTEM_FOLDER_ID) && (
                  <button
                    type="button"
                    className="ctx-item danger"
                    onClick={() => {
                      onClose();
                      onBatchDeleteNodes?.(selectedNodes.filter(n => !isRecentlyPlayedNodeId(n.id) && n.id !== SYSTEM_FOLDER_ID));
                    }}
                  >
                    <Trash2 size={14} />
                    <span className="ctx-item-label">
                      Delete {selectedNodes.filter(n => !isRecentlyPlayedNodeId(n.id) && n.id !== SYSTEM_FOLDER_ID).length} Containers
                    </span>
                    <span className="ctx-item-shortcut">⌫</span>
                  </button>
                )}
              </>
            )}
          </>
        );
      }

      // Single Node Actions
      const isFolder = node.type === 'Folder';
      const isAlbum = node.type === 'Album';
      const isArtist = node.type === 'Artist';

      // Discover (Unindexed) Node Actions - read-only, cannot be edited or added to
      if (node.id.startsWith('discover:')) {
        return (
          <>
            <div className="ctx-header">
              <CoverArt
                id={node.id}
                src={node.cover_url || node.tracks?.[0]?.cover_url}
                alt={node.name}
                size={32}
                type={isArtist ? 'artist' : 'album'}
                seed={node.name}
                rounded={isArtist ? 'full' : 4}
                heal={nodeArtNeed(node)}
              />
              <div className="ctx-header-meta">
                <div className="ctx-header-title">{node.name}</div>
                <div className="ctx-header-sub">
                  <span className="active-hero-badge" style={{ fontSize: 9, background: 'rgba(99, 102, 241, 0.25)', color: '#c7d2fe', border: '1px solid rgba(99, 102, 241, 0.4)' }}>
                    {node.type.toUpperCase()}
                  </span>
                  <span> · Discover</span>
                </div>
              </div>
            </div>

            <div className="ctx-divider" />

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onSaveDiscoverToLibrary?.(node);
              }}
            >
              <Plus size={14} style={{ color: '#818cf8' }} />
              <span className="ctx-item-label" style={{ fontWeight: 500 }}>Save to Library</span>
            </button>

            {onOpenInNewWorkspace && (
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onOpenInNewWorkspace(node);
                }}
              >
                <ExternalLink size={14} style={{ color: '#38bdf8' }} />
                <span className="ctx-item-label">Open in New Tab</span>
              </button>
            )}

            <button
              type="button"
              className="ctx-item"
              onClick={e => {
                e.stopPropagation();
                onClose();
                handleCopy(node.name, 'Name');
              }}
            >
              <Copy size={14} />
              <span className="ctx-item-label">Copy Name</span>
            </button>

            {(isArtist || isAlbum) && (
              <div
                className="ctx-item ctx-submenu-trigger"
                onMouseEnter={() => setSubmenuOpen('advanced')}
                onMouseLeave={() => setSubmenuOpen(null)}
              >
                <SlidersHorizontal size={14} style={{ color: '#a78bfa' }} />
                <span className="ctx-item-label">Advanced Tools</span>
                <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

                {submenuOpen === 'advanced' && (
                  <div className="ctx-submenu">
                    <button
                      type="button"
                      className="ctx-item"
                      onClick={e => {
                        e.stopPropagation();
                        const entType: CuratorEntityType = isArtist ? 'artist' : 'album';
                        const artistName = isArtist ? node.name : node.tracks?.[0]?.a || '';
                        const deezerIdMatch = node.id.match(/^discover:(?:artist|album):(\d+)$/);
                        handleCopyMan(entType, node.name, artistName, isAlbum ? node.name : '', {
                          deezerId: deezerIdMatch?.[1] ? parseInt(deezerIdMatch[1], 10) : undefined,
                        });
                      }}
                    >
                      {copiedKey === 'MAN' ? <Check size={14} style={{ color: '#4ade80' }} /> : <Copy size={14} style={{ color: '#38bdf8' }} />}
                      <span className="ctx-item-label">Copy MAN</span>
                      <span className="ctx-item-shortcut" style={{ fontFamily: 'monospace' }}>
                        {computeManCode(isArtist ? 'artist' : 'album', {
                          name: node.name,
                          title: node.name,
                          artist: isArtist ? node.name : node.tracks?.[0]?.a || '',
                        })}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        );
      }

      return (
        <>
          {/* Header Preview */}
          {(() => {
            const resolvedNodeCover = isFolder ? node.cover_url || null : (node.cover_url || node.tracks?.[0]?.cover_url || resolveCoverArt?.(node) || null);
            return (
              <div className="ctx-header">
                <CoverArt
                  id={node.id}
                  src={resolvedNodeCover}
                  alt={node.name}
                  size={32}
                  type={isArtist ? 'artist' : isFolder ? 'folder' : 'album'}
                  seed={node.name}
                  rounded={isArtist ? 'full' : 4}
                  heal={nodeArtNeed(node)}
                />
                <div className="ctx-header-meta">
                  <div className="ctx-header-title">{node.name}</div>
                  <div className="ctx-header-sub">
                    <span className="active-hero-badge" style={{ fontSize: 9 }}>{node.type.toUpperCase()}</span>
                    <span> · {node.tracks?.length || 0} tracks</span>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="ctx-divider" />

          {/* Rate Mode Review Actions for Node */}
          {rateModeEnabled && isReviewableNode(node) && (
            <>
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onOpenNodeReview?.(node);
                }}
              >
                <Star size={14} style={{ color: '#fbbf24', fill: '#fbbf24' }} />
                <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                  Open {node.type} Review...
                </span>
                <span className="ctx-item-shortcut">V</span>
              </button>

              {onCopyNodeReviewMarkdown && (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    onCopyNodeReviewMarkdown(node);
                  }}
                >
                  <Copy size={14} style={{ color: '#38bdf8' }} />
                  <span className="ctx-item-label">Copy Review Markdown</span>
                </button>
              )}
              <div className="ctx-divider" />
            </>
          )}

          {/* Share Album or Artist */}
          {(isAlbum || isArtist) && onShareItem && (
            <>
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onShareItem({
                    type: isArtist ? 'artist' : 'album',
                    title: node.name,
                    artist: isArtist ? node.name : (node.tracks?.[0]?.a || ''),
                    cover_url: isFolder ? undefined : (node.cover_url || node.tracks?.[0]?.cover_url || resolveCoverArt?.(node) || undefined),
                    year: node.tracks?.[0]?.y,
                    mb: node.tracks?.[0]?.mb || undefined,
                  });
                }}
              >
                <Share2 size={14} />
                <span className="ctx-item-label">Share {isArtist ? 'Artist...' : 'Album...'}</span>
              </button>
              <div className="ctx-divider" />
            </>
          )}

          {/* Open in New Workspace (Option 3 Dock) */}
          {onOpenInNewWorkspace && (
            <>
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onOpenInNewWorkspace(node);
                }}
              >
                <ExternalLink size={14} style={{ color: '#38bdf8' }} />
                <span className="ctx-item-label" style={{ fontWeight: 500 }}>Open in New Tab</span>
                <span className="ctx-item-shortcut">{mod('⌘+Click')}</span>
              </button>
              <div className="ctx-divider" />
            </>
          )}

          {/* Folder Completion Mode Toggle */}
          {(isFolder || isArtist) && onToggleFolderCompletion && (
            <>
              {(() => {
                const isEnabled = isFolderCompletionEnabled?.(node.id) || false;
                return (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      onClose();
                      onToggleFolderCompletion(node.id);
                    }}
                  >
                    <ShieldCheck size={14} style={{ color: isEnabled ? '#22c55e' : '#71717a' }} />
                    <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                      Completion Mode
                    </span>
                    <span
                      className={`settings-status-badge ${isEnabled ? 'enabled' : ''}`}
                      style={{ fontSize: 9, padding: '1px 5px', borderRadius: 3, marginLeft: 'auto' }}
                    >
                      {isEnabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })()}
              <div className="ctx-divider" />
            </>
          )}

          {/* Album Completion Status */}
          {isAlbum && (
            <>
              {(() => {
                const albumArtist = node.tracks?.[0]?.a || '';
                const isCompleted = isAlbumCompleted?.(albumArtist, node.name) || false;
                return (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      onClose();
                      onToggleAlbumCompleted?.(albumArtist, node.name, !isCompleted);
                    }}
                  >
                    {isCompleted ? (
                      <RotateCcw size={14} style={{ color: '#f59e0b' }} />
                    ) : (
                      <CheckCircle2 size={14} style={{ color: '#22c55e' }} />
                    )}
                    <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                      {isCompleted ? 'Mark as Incomplete' : 'Mark as Completed'}
                    </span>
                    <span className="ctx-item-shortcut">C</span>
                  </button>
                );
              })()}
              <div className="ctx-divider" />
            </>
          )}

          {/* Sync Tracklist & Deduplicate for Library Album nodes */}
          {isAlbum && !node.id.startsWith('discover:') && (
            <>
              {onSyncAlbumTracklist && (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    onSyncAlbumTracklist(node.id);
                  }}
                >
                  <RotateCcw size={14} style={{ color: '#818cf8' }} />
                  <span className="ctx-item-label">Sync Official Tracklist</span>
                </button>
              )}
              {onDeduplicateAlbum && (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    onDeduplicateAlbum(node.id);
                  }}
                >
                  <Layers size={14} style={{ color: '#f59e0b' }} />
                  <span className="ctx-item-label">Deduplicate Album</span>
                </button>
              )}
              <div className="ctx-divider" />
            </>
          )}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('addMusic')}
            onMouseLeave={() => setSubmenuOpen(null)}
            onClick={() => {
              onClose();
              onAddMusicToNode?.(node);
            }}
          >
            <Sparkles size={14} style={{ color: '#60a5fa' }} />
            <span className="ctx-item-label" style={{ fontWeight: 500 }}>Search Releases</span>
            <span className="ctx-item-shortcut">A</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 4 }} />

            {submenuOpen === 'addMusic' && (
              <div className="ctx-submenu">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onAddMusicToNode?.(node);
                  }}
                >
                  <Sparkles size={14} style={{ color: '#60a5fa' }} />
                  <span className="ctx-item-label">Search Releases</span>
                  <span className="ctx-item-shortcut">A</span>
                </button>
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onAddTrackToNode?.(node);
                  }}
                >
                  <Plus size={14} />
                  <span className="ctx-item-label">Add Track Manually...</span>
                  <span className="ctx-item-shortcut">T</span>
                </button>
                {isArtist && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={e => {
                      e.stopPropagation();
                      onClose();
                      onImportArtistDiscography?.([node]);
                    }}
                  >
                    <Layers size={14} style={{ color: '#818cf8' }} />
                    <span className="ctx-item-label">Import Complete Discography</span>
                    <span className="ctx-item-shortcut">D</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 2. Open Container (Hidden if this container page is already open) */}
          {node.id !== activeNodeId && (!activeNode || node.id !== activeNode.id) && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onSelectNode?.(node);
              }}
            >
              <ExternalLink size={14} />
              <span className="ctx-item-label">Open Container</span>
              <span className="ctx-item-shortcut">Enter</span>
            </button>
          )}

          {(isArtist || isAlbum) && onSendMusic && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                const first = node.tracks?.[0];
                onSendMusic({
                  type: isArtist ? 'artist' : 'album',
                  name: node.name,
                  artist: isArtist ? node.name : first?.a || '',
                  album: isArtist ? '' : node.name,
                  cover: node.cover_url || first?.cover_url || '',
                });
              }}
            >
              <SendIcon size={14} style={{ color: '#7dd3fc' }} />
              <span className="ctx-item-label">Send to…</span>
            </button>
          )}

          {isArtist && !node.id.startsWith('discover:') && onOpenArtistDiscover && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onOpenArtistDiscover(node.name);
              }}
            >
              <Compass size={14} style={{ color: '#a5b4fc' }} />
              <span className="ctx-item-label">Open Discover Page</span>
            </button>
          )}

          <div className="ctx-divider" />

          {/* 3. New Subfolder Inside */}
          <button
            type="button"
            className="ctx-item"
            onClick={e => {
              e.stopPropagation();
              onClose();
              onNewContainerInside?.(node, 'Folder');
            }}
          >
            <FolderPlus size={14} style={{ color: '#f59e0b' }} />
            <span className="ctx-item-label">New Subfolder Inside</span>
            <span className="ctx-item-shortcut">N</span>
          </button>

          {/* Copy & Cut Folder */}
          <button
            type="button"
            className="ctx-item"
            onClick={() => {
              onClose();
              onCopyItems?.('copy', undefined, node);
            }}
          >
            <Copy size={14} />
            <span className="ctx-item-label">Copy Folder</span>
            <span className="ctx-item-shortcut">{mod('⌘C')}</span>
          </button>

          <button
            type="button"
            className="ctx-item"
            onClick={() => {
              onClose();
              onCopyItems?.('cut', undefined, node);
            }}
          >
            <Scissors size={14} />
            <span className="ctx-item-label">Cut Folder</span>
            <span className="ctx-item-shortcut">{mod('⌘X')}</span>
          </button>

          {clipboard && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onPasteItems?.(node.id);
              }}
            >
              <ClipboardPaste size={14} style={{ color: '#38bdf8' }} />
              <span className="ctx-item-label">Paste {clipboard.label} into "{node.name}"</span>
              <span className="ctx-item-shortcut">{mod('⌘V')}</span>
            </button>
          )}

          {/* 4. Import Integrations (Strictly 3rd-party) */}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('import')}
            onMouseLeave={() => setSubmenuOpen(null)}
          >
            <FolderInput size={14} style={{ color: '#06b6d4' }} />
            <span className="ctx-item-label">Import Integrations</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

            {submenuOpen === 'import' && (
              <div className="ctx-submenu">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenTuneImport?.(node);
                  }}
                >
                  <FileText size={14} style={{ color: '#06b6d4' }} />
                  <span className="ctx-item-label">Tune My Music (.csv)</span>
                  <span className="ctx-item-badge">CSV</span>
                </button>
              </div>
            )}
          </div>

          {/* 5. Advanced Tools Submenu */}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('advanced')}
            onMouseLeave={() => setSubmenuOpen(null)}
          >
            <SlidersHorizontal size={14} style={{ color: '#a78bfa' }} />
            <span className="ctx-item-label">Advanced Tools</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

            {submenuOpen === 'advanced' && (
              <div className="ctx-submenu">
                {(isAlbum || isArtist) && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={e => {
                      e.stopPropagation();
                      onClose();
                      onRefreshArtwork?.(node);
                    }}
                  >
                    <ImageIcon size={14} />
                    <span className="ctx-item-label">Refresh Discogs Artwork</span>
                  </button>
                )}

                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onResolveNodeIsrcs?.(node);
                  }}
                >
                  <Sparkles size={14} style={{ color: '#60a5fa' }} />
                  <span className="ctx-item-label">Resolve Missing ISRCs</span>
                  <span className="ctx-item-shortcut">R</span>
                </button>

                {(isAlbum || isArtist) && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={e => {
                      e.stopPropagation();
                      const entType: CuratorEntityType = isArtist ? 'artist' : 'album';
                      const artistName = isArtist ? node.name : node.tracks?.[0]?.a || '';
                      handleCopyMan(entType, node.name, artistName, isAlbum ? node.name : '');
                    }}
                  >
                    {copiedKey === 'MAN' ? <Check size={14} style={{ color: '#4ade80' }} /> : <Copy size={14} style={{ color: '#38bdf8' }} />}
                    <span className="ctx-item-label">Copy MAN</span>
                    <span className="ctx-item-shortcut" style={{ fontFamily: 'monospace' }}>
                      {computeManCode(isArtist ? 'artist' : 'album', {
                        name: node.name,
                        title: node.name,
                        artist: isArtist ? node.name : node.tracks?.[0]?.a || '',
                      })}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    handleCopy(node.name, 'Container Name');
                  }}
                >
                  {copiedKey === 'Container Name' ? <Check size={14} style={{ color: '#4ade80' }} /> : <Copy size={14} />}
                  <span className="ctx-item-label">Copy Name</span>
                </button>
              </div>
            )}
          </div>

          <div className="ctx-divider" />

          {/* 5b. Set Category (for regular folders) */}
          {!isRecentlyPlayedNodeId(node.id) && node.id !== SYSTEM_FOLDER_ID && (
            <div
              className={`ctx-submenu-trigger ${submenuOpen === 'category' ? 'submenu-active' : ''}`}
              onMouseEnter={() => setSubmenuOpen('category')}
              onMouseLeave={() => setSubmenuOpen(null)}
            >
              <button type="button" className="ctx-item">
                <FolderTree size={14} style={{ color: '#a78bfa' }} />
                <span className="ctx-item-label">
                  {node.category ? `Category: ${node.category}` : 'Set Category...'}
                </span>
                <ChevronRight size={12} className="ctx-arrow" />
              </button>

              {submenuOpen === 'category' && (
                <div className="ctx-submenu">
                  {availableCategories && availableCategories.length > 0 && (
                    <>
                      {availableCategories.map(cat => (
                        <button
                          key={cat}
                          type="button"
                          className="ctx-item"
                          onClick={() => {
                            onClose();
                            onSetNodeCategory?.(node, cat);
                          }}
                        >
                          {node.category === cat ? <Check size={13} style={{ color: '#38bdf8' }} /> : <span style={{ width: 13 }} />}
                          <span className="ctx-item-label">{cat}</span>
                        </button>
                      ))}
                      <div className="ctx-divider" />
                    </>
                  )}
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={async () => {
                      onClose();
                      const newCat = await promptNewCategory();
                      if (newCat) onSetNodeCategory?.(node, newCat);
                    }}
                  >
                    <Plus size={13} />
                    <span className="ctx-item-label">New Category...</span>
                  </button>
                  {node.category && (
                    <button
                      type="button"
                      className="ctx-item danger"
                      onClick={() => {
                        onClose();
                        onSetNodeCategory?.(node, null);
                      }}
                    >
                      <Trash2 size={13} />
                      <span className="ctx-item-label">Remove Category</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 6. Rename / Edit Container (Immutable for system folders) */}
          {!isRecentlyPlayedNodeId(node.id) && node.id !== SYSTEM_FOLDER_ID && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onEditNode?.(node);
              }}
            >
              <Pencil size={14} />
              <span className="ctx-item-label">Rename / Edit Container...</span>
              <span className="ctx-item-shortcut">E</span>
            </button>
          )}

          {/* 6b. Deezer Recently Played Sync Action */}
          {isRecentlyPlayedNodeId(node.id) && onSyncDeezerRecentlyPlayed && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onSyncDeezerRecentlyPlayed();
              }}
            >
              <RefreshCw size={14} style={{ color: '#38bdf8' }} />
              <span className="ctx-item-label">Sync Deezer History Now</span>
            </button>
          )}

          {/* 7. Delete Container (Inremovable for system folders) */}
          {!isRecentlyPlayedNodeId(node.id) && node.id !== SYSTEM_FOLDER_ID && (
            <button
              type="button"
              className="ctx-item danger"
              onClick={() => {
                onClose();
                onDeleteNode?.(node);
              }}
            >
              <Trash2 size={14} />
              <span className="ctx-item-label">Delete Container</span>
              <span className="ctx-item-shortcut">⌫</span>
            </button>
          )}
        </>
      );
    }

    // =========================================================================
    // 3. Main Table Background / Empty Library Area
    // =========================================================================
    if (target.type === 'table') {
      const activeNode = target.activeNode;
      const isAlbum = activeNode?.type === 'Album';

      // System Recently Played Table Actions - unchangeable read-only folder
      if (isRecentlyPlayedNodeId(activeNode?.id)) {
        return (
          <>
            <div className="ctx-header">
              <div className="ctx-header-icon" style={{ background: 'rgba(56, 189, 248, 0.15)', color: '#38bdf8' }}>
                <Clock size={16} />
              </div>
              <div className="ctx-header-meta">
                <div className="ctx-header-title">{activeNode.name}</div>
                <div className="ctx-header-sub">
                  <span className="active-hero-badge" style={{ fontSize: 9 }}>SYSTEM FOLDER</span>
                  <span> · Unchangeable History</span>
                </div>
              </div>
            </div>

            <div className="ctx-divider" />

            {onSyncDeezerRecentlyPlayed && (
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onSyncDeezerRecentlyPlayed();
                }}
              >
                <RefreshCw size={14} style={{ color: '#38bdf8' }} />
                <span className="ctx-item-label" style={{ fontWeight: 500 }}>Sync Deezer History Now</span>
              </button>
            )}

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onOpenCommandPalette?.();
              }}
            >
              <Command size={14} />
              <span className="ctx-item-label">Command Palette</span>
              <span className="ctx-item-shortcut">{mod('⌘K')}</span>
            </button>

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onRefreshLibrary?.();
              }}
            >
              <RefreshCw size={14} />
              <span className="ctx-item-label">Refresh Library</span>
            </button>
          </>
        );
      }

      // Discover (Unindexed) Table Actions - read-only
      if (activeNode?.id.startsWith('discover:')) {
        return (
          <>
            <div className="ctx-header">
              <div className="ctx-header-icon" style={{ background: 'rgba(99, 102, 241, 0.2)', color: '#a5b4fc', border: '1px solid rgba(99, 102, 241, 0.4)' }}>
                <Compass size={16} />
              </div>
              <div className="ctx-header-meta">
                <div className="ctx-header-title">{activeNode.name}</div>
                <div className="ctx-header-sub">
                  <span className="active-hero-badge" style={{ fontSize: 9 }}>{activeNode.type.toUpperCase()}</span>
                  <span> · Discover</span>
                </div>
              </div>
            </div>

            <div className="ctx-divider" />

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onSaveDiscoverToLibrary?.(activeNode);
              }}
            >
              <Plus size={14} style={{ color: '#818cf8' }} />
              <span className="ctx-item-label" style={{ fontWeight: 500 }}>Save to Library</span>
            </button>

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onOpenCommandPalette?.();
              }}
            >
              <Command size={14} />
              <span className="ctx-item-label">Command Palette</span>
              <span className="ctx-item-shortcut">{mod('⌘K')}</span>
            </button>

            <button
              type="button"
              className="ctx-item"
              onClick={e => {
                e.stopPropagation();
                onClose();
                handleCopy(activeNode.name, 'Name');
              }}
            >
              <Copy size={14} />
              <span className="ctx-item-label">Copy Name</span>
            </button>
          </>
        );
      }

      // Profile Table Actions
      if (activeNode?.id.startsWith('profile:')) {
        return (
          <>
            <div className="ctx-header">
              <div className="ctx-header-icon" style={{ background: 'rgba(56, 189, 248, 0.16)', color: '#7dd3fc', border: '1px solid rgba(56, 189, 248, 0.35)' }}>
                <User size={16} />
              </div>
              <div className="ctx-header-meta">
                <div className="ctx-header-title">{activeNode.name}</div>
                <div className="ctx-header-sub">
                  <span className="active-hero-badge" style={{ fontSize: 9 }}>PROFILE</span>
                  <span> · Library</span>
                </div>
              </div>
            </div>

            <div className="ctx-divider" />

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onOpenNewContainer?.();
              }}
            >
              <FolderPlus size={14} style={{ color: '#38bdf8' }} />
              <span className="ctx-item-label">New Crate / Folder</span>
              <span className="ctx-item-shortcut">N</span>
            </button>

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onOpenImport?.();
              }}
            >
              <Sparkles size={14} style={{ color: '#60a5fa' }} />
              <span className="ctx-item-label">Search &amp; Import Releases</span>
              <span className="ctx-item-shortcut">A</span>
            </button>

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onOpenCommandPalette?.();
              }}
            >
              <Command size={14} />
              <span className="ctx-item-label">Command Palette</span>
              <span className="ctx-item-shortcut">{mod('⌘K')}</span>
            </button>

            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onRefreshLibrary?.();
              }}
            >
              <RefreshCw size={14} />
              <span className="ctx-item-label">Refresh Library</span>
            </button>
          </>
        );
      }

      return (
        <>
          <div className="ctx-header">
            <div className="ctx-header-icon">
              <Music size={16} />
            </div>
            <div className="ctx-header-meta">
              <div className="ctx-header-title">{activeNode ? activeNode.name : 'Library View'}</div>
              <div className="ctx-header-sub">Quick Actions</div>
            </div>
          </div>

          <div className="ctx-divider" />

          {/* Share Active Album or Artist */}
          {activeNode && (activeNode.type === 'Album' || activeNode.type === 'Artist') && onShareItem && (
            <>
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  onShareItem({
                    type: activeNode.type === 'Artist' ? 'artist' : 'album',
                    title: activeNode.name,
                    artist: activeNode.type === 'Artist' ? activeNode.name : (activeNode.tracks?.[0]?.a || ''),
                    cover_url: activeNode.cover_url || activeNode.tracks?.[0]?.cover_url || resolveCoverArt?.(activeNode) || undefined,
                    year: activeNode.tracks?.[0]?.y,
                    mb: activeNode.tracks?.[0]?.mb || undefined,
                  });
                }}
              >
                <Share2 size={14} />
                <span className="ctx-item-label">Share {activeNode.type === 'Artist' ? 'Artist...' : 'Album...'}</span>
              </button>
              <div className="ctx-divider" />
            </>
          )}

          {/* Folder Completion Mode Toggle for Active Container */}
          {activeNode && (activeNode.type === 'Folder' || activeNode.type === 'Artist') && onToggleFolderCompletion && (
            <>
              {(() => {
                const isEnabled = isFolderCompletionEnabled?.(activeNode.id) || false;
                return (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      onClose();
                      onToggleFolderCompletion(activeNode.id);
                    }}
                  >
                    <ShieldCheck size={14} style={{ color: isEnabled ? '#22c55e' : '#71717a' }} />
                    <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                      Completion Mode
                    </span>
                    <span
                      className={`settings-status-badge ${isEnabled ? 'enabled' : ''}`}
                      style={{ fontSize: 9, padding: '1px 5px', borderRadius: 3, marginLeft: 'auto' }}
                    >
                      {isEnabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })()}
              <div className="ctx-divider" />
            </>
          )}

          {/* Status Completion Toggle for Active Album Page */}
          {isAlbum && activeNode && (
            <>
              {(() => {
                const activeArtist = activeNode.tracks?.[0]?.a || '';
                const isCompleted = isAlbumCompleted?.(activeArtist, activeNode.name) || false;
                return (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={() => {
                      onClose();
                      onToggleAlbumCompleted?.(activeArtist, activeNode.name, !isCompleted);
                    }}
                  >
                    {isCompleted ? (
                      <RotateCcw size={14} style={{ color: '#f59e0b' }} />
                    ) : (
                      <CheckCircle2 size={14} style={{ color: '#22c55e' }} />
                    )}
                    <span className="ctx-item-label" style={{ fontWeight: 500 }}>
                      {isCompleted ? 'Mark Incomplete' : 'Mark Completed'}
                    </span>
                    <span className="ctx-item-shortcut">C</span>
                  </button>
                );
              })()}
              <div className="ctx-divider" />
            </>
          )}

          {/* Album and artist pages (Discover ones too): send it to a friend */}
          {activeNode && (activeNode.type === 'Album' || activeNode.type === 'Artist') && !activeNode.id.startsWith('discover:track:') && onSendMusic && (
            <>
              <button
                type="button"
                className="ctx-item"
                onClick={() => {
                  onClose();
                  const artistPage = activeNode.type === 'Artist';
                  const first = activeNode.tracks?.[0];
                  onSendMusic({
                    type: artistPage ? 'artist' : 'album',
                    name: activeNode.name,
                    artist: artistPage ? activeNode.name : first?.a || '',
                    album: artistPage ? '' : activeNode.name,
                    cover: activeNode.cover_url || first?.cover_url || '',
                  });
                }}
              >
                <SendIcon size={14} style={{ color: '#7dd3fc' }} />
                <span className="ctx-item-label">Send to…</span>
              </button>
              <div className="ctx-divider" />
            </>
          )}

          {/* Library artist page: whole discography and the artist's Discover page */}
          {activeNode?.type === 'Artist' && !activeNode.id.startsWith('discover:') && (onImportArtistDiscography || onOpenArtistDiscover) && (
            <>
              {onImportArtistDiscography && (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    onImportArtistDiscography([activeNode]);
                  }}
                >
                  <Layers size={14} style={{ color: '#818cf8' }} />
                  <span className="ctx-item-label">Import Complete Discography</span>
                </button>
              )}
              {onOpenArtistDiscover && (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    onOpenArtistDiscover(activeNode.name);
                  }}
                >
                  <Compass size={14} style={{ color: '#a5b4fc' }} />
                  <span className="ctx-item-label">Open Discover Page</span>
                </button>
              )}
              <div className="ctx-divider" />
            </>
          )}

          {/* Sync Tracklist & Deduplicate for Active Library Album */}
          {isAlbum && activeNode && !activeNode.id.startsWith('discover:') && (
            <>
              {onSyncAlbumTracklist && (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    onSyncAlbumTracklist(activeNode.id);
                  }}
                >
                  <RotateCcw size={14} style={{ color: '#818cf8' }} />
                  <span className="ctx-item-label">Sync Official Tracklist</span>
                </button>
              )}
              {onDeduplicateAlbum && (
                <button
                  type="button"
                  className="ctx-item"
                  onClick={() => {
                    onClose();
                    onDeduplicateAlbum(activeNode.id);
                  }}
                >
                  <Layers size={14} style={{ color: '#f59e0b' }} />
                  <span className="ctx-item-label">Deduplicate Album</span>
                </button>
              )}
              <div className="ctx-divider" />
            </>
          )}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('addMusic')}
            onMouseLeave={() => setSubmenuOpen(null)}
            onClick={() => {
              onClose();
              onOpenImport?.();
            }}
          >
            <Sparkles size={14} style={{ color: '#60a5fa' }} />
            <span className="ctx-item-label" style={{ fontWeight: 500 }}>Search Releases</span>
            <span className="ctx-item-shortcut">A</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 4 }} />

            {submenuOpen === 'addMusic' && (
              <div className="ctx-submenu">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenImport?.();
                  }}
                >
                  <Sparkles size={14} style={{ color: '#60a5fa' }} />
                  <span className="ctx-item-label">Search Releases</span>
                  <span className="ctx-item-shortcut">A</span>
                </button>
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenNewTrack?.();
                  }}
                >
                  <Plus size={14} />
                  <span className="ctx-item-label">Add Track Manually...</span>
                  <span className="ctx-item-shortcut">T</span>
                </button>
              </div>
            )}
          </div>

          {/* 2. New Subfolder Here */}
          <button
            type="button"
            className="ctx-item"
            onClick={e => {
              e.stopPropagation();
              onClose();
              if (activeNode) onNewContainerInside?.(activeNode, 'Folder');
              else onOpenNewContainer?.('Folder');
            }}
          >
            <FolderPlus size={14} style={{ color: '#f59e0b' }} />
            <span className="ctx-item-label">New Subfolder Here</span>
            <span className="ctx-item-shortcut">N</span>
          </button>

          {clipboard && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onPasteItems?.(activeNode?.id);
              }}
            >
              <ClipboardPaste size={14} style={{ color: '#38bdf8' }} />
              <span className="ctx-item-label">
                Paste {clipboard.label} {activeNode ? `into "${activeNode.name}"` : 'Here'}
              </span>
              <span className="ctx-item-shortcut">{mod('⌘V')}</span>
            </button>
          )}

          <div className="ctx-divider" />

          {/* 3. Import Integrations (Strictly 3rd-party) */}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('import')}
            onMouseLeave={() => setSubmenuOpen(null)}
          >
            <FolderInput size={14} style={{ color: '#06b6d4' }} />
            <span className="ctx-item-label">Import Integrations</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

            {submenuOpen === 'import' && (
              <div className="ctx-submenu">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenTuneImport?.(activeNode);
                  }}
                >
                  <FileText size={14} style={{ color: '#06b6d4' }} />
                  <span className="ctx-item-label">Tune My Music (.csv)</span>
                  <span className="ctx-item-badge">CSV</span>
                </button>
              </div>
            )}
          </div>

          {/* 4. Advanced Tools Submenu */}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('advanced')}
            onMouseLeave={() => setSubmenuOpen(null)}
          >
            <SlidersHorizontal size={14} style={{ color: '#a78bfa' }} />
            <span className="ctx-item-label">Advanced Tools</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

            {submenuOpen === 'advanced' && (
              <div className="ctx-submenu">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenCommandPalette?.();
                  }}
                >
                  <Command size={14} />
                  <span className="ctx-item-label">Command Palette</span>
                  <span className="ctx-item-shortcut">{mod('⌘K')}</span>
                </button>
                {activeNode && (activeNode.type === 'Artist' || activeNode.type === 'Album') && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={e => {
                      e.stopPropagation();
                      const isArt = activeNode.type === 'Artist';
                      const artistName = isArt ? activeNode.name : activeNode.tracks?.[0]?.a || '';
                      handleCopyMan(isArt ? 'artist' : 'album', activeNode.name, artistName, !isArt ? activeNode.name : '');
                    }}
                  >
                    {copiedKey === 'MAN' ? <Check size={14} style={{ color: '#4ade80' }} /> : <Copy size={14} style={{ color: '#38bdf8' }} />}
                    <span className="ctx-item-label">Copy MAN</span>
                    <span className="ctx-item-shortcut" style={{ fontFamily: 'monospace' }}>
                      {computeManCode(activeNode.type === 'Artist' ? 'artist' : 'album', {
                        name: activeNode.name,
                        title: activeNode.name,
                        artist: activeNode.type === 'Artist' ? activeNode.name : activeNode.tracks?.[0]?.a || '',
                      })}
                    </span>
                  </button>
                )}
                {activeNode && (
                  <button
                    type="button"
                    className="ctx-item"
                    onClick={e => {
                      e.stopPropagation();
                      onClose();
                      onResolveNodeIsrcs?.(activeNode);
                    }}
                  >
                    <Sparkles size={14} style={{ color: '#60a5fa' }} />
                    <span className="ctx-item-label">Resolve Missing ISRCs</span>
                    <span className="ctx-item-shortcut">R</span>
                  </button>
                )}
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onRefreshLibrary?.();
                  }}
                >
                  <RefreshCw size={14} />
                  <span className="ctx-item-label">Refresh Library</span>
                </button>
              </div>
            )}
          </div>
        </>
      );
    }

    // =========================================================================
    // 4. Sidebar Root / Tree Background
    // =========================================================================
    if (target.type === 'sidebar') {
      return (
        <>
          <div className="ctx-header">
            <div className="ctx-header-icon">
              <Folder size={16} />
            </div>
            <div className="ctx-header-meta">
              <div className="ctx-header-title">Library Sidebar</div>
              <div className="ctx-header-sub">Root Operations</div>
            </div>
          </div>

          <div className="ctx-divider" />

          {/* 1. TOP ITEM: Search Releases */}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('addMusic')}
            onMouseLeave={() => setSubmenuOpen(null)}
            onClick={() => {
              onClose();
              onOpenImport?.();
            }}
          >
            <Sparkles size={14} style={{ color: '#60a5fa' }} />
            <span className="ctx-item-label" style={{ fontWeight: 500 }}>Search Releases</span>
            <span className="ctx-item-shortcut">A</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 4 }} />

            {submenuOpen === 'addMusic' && (
              <div className="ctx-submenu">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenImport?.();
                  }}
                >
                  <Sparkles size={14} style={{ color: '#60a5fa' }} />
                  <span className="ctx-item-label">Search Releases</span>
                  <span className="ctx-item-shortcut">A</span>
                </button>
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenNewTrack?.();
                  }}
                >
                  <Plus size={14} />
                  <span className="ctx-item-label">Add Track Manually...</span>
                  <span className="ctx-item-shortcut">T</span>
                </button>
              </div>
            )}
          </div>

          {/* 2. New Root Container Submenu */}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('newContainer')}
            onMouseLeave={() => setSubmenuOpen(null)}
          >
            <FolderPlus size={14} style={{ color: '#f59e0b' }} />
            <span className="ctx-item-label">New Root Container</span>
            <span className="ctx-item-shortcut">N</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

            {submenuOpen === 'newContainer' && (
              <div className="ctx-submenu">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenNewContainer?.('Folder');
                  }}
                >
                  <Folder size={14} style={{ color: '#f59e0b' }} />
                  <span className="ctx-item-label">New Folder</span>
                </button>
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenNewContainer?.('Album');
                  }}
                >
                  <Disc size={14} style={{ color: '#818cf8' }} />
                  <span className="ctx-item-label">New Album</span>
                </button>
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenNewContainer?.('Artist');
                  }}
                >
                  <User size={14} style={{ color: '#10b981' }} />
                  <span className="ctx-item-label">New Artist</span>
                </button>
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenNewContainer?.('Playlist');
                  }}
                >
                  <ListMusic size={14} style={{ color: '#38bdf8' }} />
                  <span className="ctx-item-label">New Playlist</span>
                </button>
              </div>
            )}
          </div>

          {clipboard && (
            <button
              type="button"
              className="ctx-item"
              onClick={() => {
                onClose();
                onPasteItems?.();
              }}
            >
              <ClipboardPaste size={14} style={{ color: '#38bdf8' }} />
              <span className="ctx-item-label">Paste {clipboard.label}</span>
              <span className="ctx-item-shortcut">{mod('⌘V')}</span>
            </button>
          )}

          {/* 3. Import Integrations */}
          <div
            className="ctx-item ctx-submenu-trigger"
            onMouseEnter={() => setSubmenuOpen('import')}
            onMouseLeave={() => setSubmenuOpen(null)}
          >
            <FolderInput size={14} style={{ color: '#06b6d4' }} />
            <span className="ctx-item-label">Import Integrations</span>
            <ChevronRight size={13} style={{ color: 'var(--mu)', marginLeft: 'auto' }} />

            {submenuOpen === 'import' && (
              <div className="ctx-submenu">
                <button
                  type="button"
                  className="ctx-item"
                  onClick={e => {
                    e.stopPropagation();
                    onClose();
                    onOpenTuneImport?.(null);
                  }}
                >
                  <FileText size={14} style={{ color: '#06b6d4' }} />
                  <span className="ctx-item-label">Tune My Music (.csv)</span>
                  <span className="ctx-item-badge">CSV</span>
                </button>
              </div>
            )}
          </div>

          <div className="ctx-divider" />

          {/* Command Palette */}
          <button
            type="button"
            className="ctx-item"
            onClick={() => {
              onClose();
              onOpenCommandPalette?.();
            }}
          >
            <Command size={14} />
            <span className="ctx-item-label">Command Palette</span>
            <span className="ctx-item-shortcut">{mod('⌘K')}</span>
          </button>

          {/* Refresh Library */}
          <button
            type="button"
            className="ctx-item"
            onClick={() => {
              onClose();
              onRefreshLibrary?.();
            }}
          >
            <RefreshCw size={14} />
            <span className="ctx-item-label">Refresh Library</span>
          </button>
        </>
      );
    }

    return null;
  };

  return (
    <div
      ref={menuRef}
      className={`ctx-menu ${opensLeft ? 'opens-left' : ''} ${opensUp ? 'opens-up' : ''}`}
      style={{
        left: position.x,
        top: position.y,
      }}
      role="menu"
    >
      {renderContent()}
    </div>
  );
};
