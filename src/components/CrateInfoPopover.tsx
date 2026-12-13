import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { nodeArtNeed } from '../services/artHeal';
import { createPortal } from 'react-dom';
import { Pencil, Pin, PinOff } from 'lucide-react';
import type { LibraryNode } from '../types';
import { isSystemNode } from '../types';
import { flattenTracks, fmtTotalRuntime } from '../utils';
import { CoverArt } from './CoverArt';

interface Props {
  node: LibraryNode;
  /** The info button the popup belongs to. */
  anchor: HTMLElement;
  /** Names of the folders above this one. */
  location: string[];
  /** Only top-level crates can be pinned, not items inside a crate. */
  canPin: boolean;
  isPinned: boolean;
  onEdit: () => void;
  onTogglePin: () => void;
  onClose: () => void;
}

const GAP = 8;

function countContainers(node: LibraryNode): { folders: number; artists: number; albums: number } {
  const totals = { folders: 0, artists: 0, albums: 0 };
  for (const child of node.children || []) {
    if (child.type === 'Album') totals.albums++;
    else if (child.type === 'Artist') totals.artists++;
    else totals.folders++;
    const nested = countContainers(child);
    totals.folders += nested.folders;
    totals.artists += nested.artists;
    totals.albums += nested.albums;
  }
  return totals;
}

/** Small details popup for a library drawer item, with edit and pin. */
export const CrateInfoPopover: React.FC<Props> = ({
  node,
  anchor,
  location,
  canPin,
  isPinned,
  onEdit,
  onTogglePin,
  onClose,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const isSystem = isSystemNode(node.id);

  useLayoutEffect(() => {
    const popup = ref.current?.getBoundingClientRect();
    if (!popup) return;
    const rect = anchor.getBoundingClientRect();
    const fitsRight = rect.right + GAP + popup.width <= window.innerWidth - GAP;
    const left = fitsRight ? rect.right + GAP : rect.left - GAP - popup.width;
    const top = Math.min(rect.top - 6, window.innerHeight - popup.height - GAP);
    setPosition({ top: Math.max(GAP, top), left: Math.max(GAP, left) });
  }, [anchor, node.id]);

  useEffect(() => {
    ref.current?.focus();
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !anchor.contains(target)) onClose();
    };
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      onClose();
      anchor.focus();
    };
    document.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onClose);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anchor, onClose]);

  const tracks = flattenTracks(node);
  const { folders, artists, albums } = countContainers(node);
  const details: [string, React.ReactNode][] = [
    ['Tracks', tracks.length.toLocaleString()],
    ...(tracks.length > 0 ? ([['Runtime', fmtTotalRuntime(tracks)]] as [string, string][]) : []),
    ...(albums > 0 ? ([['Albums', albums.toLocaleString()]] as [string, string][]) : []),
    ...(artists > 0 ? ([['Artists', artists.toLocaleString()]] as [string, string][]) : []),
    ...(folders > 0 ? ([['Folders inside', folders.toLocaleString()]] as [string, string][]) : []),
    ...(node.category ? ([['Category', node.category]] as [string, string][]) : []),
    ['Location', location.length > 0 ? location.join(' / ') : 'Library root'],
  ];

  return createPortal(
    <div
      ref={ref}
      className="crate-info-popover"
      role="dialog"
      aria-label={`About ${node.name}`}
      tabIndex={-1}
      style={position ?? { top: 0, left: 0, visibility: 'hidden' }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="crate-info-head">
        <CoverArt
          id={node.id}
          src={node.cover_url}
          alt={node.name}
          size={36}
          type={node.type === 'Folder' || !node.cover_url ? 'folder' : node.type === 'Artist' ? 'artist' : 'album'}
          seed={node.name}
          rounded={node.type === 'Artist' ? 'full' : 5}
          heal={nodeArtNeed(node)}
        />
        <div className="crate-info-title-wrap">
          <div className="crate-info-title">{node.name}</div>
          <div className="crate-info-sub">
            {isSystem ? 'System crate' : node.type}
            {isPinned && ' · Pinned'}
          </div>
        </div>
      </div>

      <dl className="crate-info-details">
        {details.map(([label, value]) => (
          <React.Fragment key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </React.Fragment>
        ))}
      </dl>

      {isSystem ? (
        <div className="crate-info-note">Kept up to date by Yama, so it can't be edited or pinned.</div>
      ) : (
        <div className="crate-info-actions">
          <button type="button" onClick={onEdit}>
            <Pencil size={12} />
            <span>Edit</span>
          </button>
          {canPin && (
            <button type="button" className={isPinned ? 'is-pinned' : ''} onClick={onTogglePin}>
              {isPinned ? <PinOff size={12} /> : <Pin size={12} />}
              <span>{isPinned ? 'Unpin' : 'Pin'}</span>
            </button>
          )}
        </div>
      )}
    </div>,
    document.body
  );
};
