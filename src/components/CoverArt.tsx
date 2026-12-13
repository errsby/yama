import React, { useState, useEffect, useRef } from 'react';
import { artNeedKey, needArt, useHealedArt, type ArtNeed } from '../services/artHeal';
import { Disc, User, Music, ListMusic, Sliders } from 'lucide-react';
import { crateArtAddress, crateArtDataUri, crateArtUrl, getUserThumbnailSalt, isCrateArtUrl, parseCrateArtId } from '../services/crateArt';

/** The thumbnail URL for a folder: the saved one, or the one it has been showing in this browser. */
export function folderArtUrl(folder: { id?: string | number | null; name: string; cover_url?: string | null }): string {
  if (isCrateArtUrl(folder.cover_url)) return folder.cover_url!;
  return crateArtUrl(
    [folder.name.trim() || 'Crate', folder.id ? String(folder.id) : '', getUserThumbnailSalt()]
      .filter(Boolean)
      .join(':::')
  );
}

const GRADIENTS = [
  'linear-gradient(135deg, #7c3aed 0%, #4f46e5 100%)', // Deep Violet / Indigo
  'linear-gradient(135deg, #ec4899 0%, #8b5cf6 100%)', // Fuchsia / Violet
  'linear-gradient(135deg, #06b6d4 0%, #2563eb 100%)', // Cyan / Blue
  'linear-gradient(135deg, #10b981 0%, #059669 100%)', // Emerald / Mint
  'linear-gradient(135deg, #f59e0b 0%, #ea580c 100%)', // Amber / Flame
  'linear-gradient(135deg, #6366f1 0%, #d946ef 100%)', // Electric Indigo / Magenta
  'linear-gradient(135deg, #f43f5e 0%, #be123c 100%)', // Rose / Crimson
  'linear-gradient(135deg, #14b8a6 0%, #0284c7 100%)', // Teal / Deep Sky
  'linear-gradient(135deg, #8b5cf6 0%, #ec4899 100%)', // Purple / Hot Pink
  'linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%)', // Sapphire Blue
  'linear-gradient(135deg, #84cc16 0%, #15803d 100%)', // Lime / Forest
  'linear-gradient(135deg, #d97706 0%, #b45309 100%)', // Warm Bronze
];

function getGradient(seed?: string): string {
  if (!seed) return GRADIENTS[0] || 'linear-gradient(135deg, #7c3aed 0%, #4f46e5 100%)';
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }
  return GRADIENTS[Math.abs(hash) % GRADIENTS.length] || GRADIENTS[0] || 'linear-gradient(135deg, #7c3aed 0%, #4f46e5 100%)';
}

function getInitials(text?: string): string {
  if (!text) return '';
  const words = text.trim().split(/\s+/).filter(Boolean);
  const w1 = words[0];
  const w2 = words[1];
  if (w1 && w2 && w1[0] && w2[0]) {
    return (w1[0] + w2[0]).toUpperCase();
  }
  return text.slice(0, 2).toUpperCase();
}

export interface CoverArtProps {
  id?: string | number | null;
  src?: string | null;
  alt?: string;
  size?: number;
  rounded?: number | 'full';
  type?: 'album' | 'artist' | 'track' | 'playlist' | 'folder' | string;
  seed?: string;
  className?: string;
  style?: React.CSSProperties;
  /** Called when the picture fails to load (the placeholder shows instead). */
  onLoadError?: (src: string) => void;
  /**
   * What this picture is of, so a missing or broken one can be found (services/artHeal). Looked up only
   * once it is on screen, for signed-in people, a few at a time; the answer is shared site-wide.
   */
  heal?: ArtNeed | null;
}

export const CoverArt: React.FC<CoverArtProps> = ({
  id,
  src,
  alt = 'Cover',
  size = 28,
  rounded = 4,
  type = 'album',
  seed,
  className = '',
  style,
  onLoadError,
  heal,
}) => {
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setLoadFailed(false);
  }, [src]);

  const isFolder = type === 'folder' || type === 'Folder';

  // Healing: only for a picture that is missing or broken, and only once it scrolls into view
  const ownMissing = !src || !src.trim() || src === '—' || loadFailed;
  const healable = Boolean(heal) && !isFolder && !parseCrateArtId(src) && ownMissing;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    if (!healable || onScreen) return;
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return setOnScreen(true);
    const coverObserver = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setOnScreen(true);
    }, { rootMargin: '200px' });
    coverObserver.observe(el);
    return () => coverObserver.disconnect();
  }, [healable, onScreen]);
  const healed = useHealedArt(healable && onScreen && heal ? [heal] : [], true);
  const healedSrc = heal ? healed.get(artNeedKey(heal)) || '' : '';
  const [healFailed, setHealFailed] = useState('');
  const baseSeed = seed?.trim() || alt?.trim() || (isFolder ? 'Crate' : '');
  const borderRadius = rounded === 'full' ? '50%' : `${rounded}px`;

  // System Folder special icon rendering
  if (id === 'system' || (isFolder && baseSeed.toLowerCase() === 'system')) {
    const iconSize = Math.max(10, Math.round(size * 0.52));
    return (
      <div
        className={`cover-art-wrapper system-folder-icon ${className}`}
        title="System Folder"
        style={{
          width: size,
          height: size,
          minWidth: size,
          minHeight: size,
          borderRadius,
          position: 'relative',
          overflow: 'hidden',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #1e2029 0%, #0d0e12 100%)',
          border: '1px solid rgba(255, 255, 255, 0.16)',
          boxShadow: size >= 40 ? '0 4px 14px rgba(0, 0, 0, 0.6)' : '0 1px 4px rgba(0, 0, 0, 0.3)',
          flexShrink: 0,
          color: '#38bdf8',
          ...style,
        }}
      >
        <Sliders size={iconSize} strokeWidth={2.2} />
      </div>
    );
  }

  // Folders only ever show crate art (never taken over by child album or track covers)
  const crateArtId = isFolder
    ? parseCrateArtId(folderArtUrl({ id, name: baseSeed, cover_url: src }))
    : parseCrateArtId(src);
  const ownImage = !!src && !loadFailed && src.trim() !== '' && src !== '—';
  const shownSrc = ownImage ? src! : healedSrc && healFailed !== healedSrc ? healedSrc : '';
  const hasValidImage = !!shownSrc;

  if (crateArtId) {
    return (
      <div
        className={`cover-art-wrapper funky-thumbnail ${className}`}
        title={baseSeed || 'Crate'}
        style={{
          width: size,
          height: size,
          minWidth: size,
          minHeight: size,
          borderRadius,
          position: 'relative',
          overflow: 'hidden',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          boxShadow: size >= 40 ? '0 4px 14px rgba(0, 0, 0, 0.5)' : '0 1px 4px rgba(0, 0, 0, 0.25)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          flexShrink: 0,
          ...style,
        }}
      >
        <img
          // The real, openable address; drawn locally only when no server answers (offline, static hosting)
          src={loadFailed ? crateArtDataUri(crateArtId) : crateArtAddress(crateArtId)}
          onError={() => setLoadFailed(true)}
          alt=""
          draggable={false}
          style={{ width: '100%', height: '100%', display: 'block' }}
        />
      </div>
    );
  }

  // Standard album/artist/playlist fallback or image render
  const bgGradient = getGradient(seed || alt || '');
  const iconSize = Math.max(10, Math.round(size * 0.44));

  const renderFallbackIcon = () => {
    if (size >= 32 && seed && seed.trim()) {
      const initials = getInitials(seed);
      return (
        <span
          style={{
            fontSize: Math.max(10, Math.round(size * 0.36)),
            fontWeight: 700,
            letterSpacing: '-0.02em',
            color: 'rgba(255, 255, 255, 0.95)',
            textShadow: '0 1px 3px rgba(0,0,0,0.5)',
            lineHeight: 1,
            userSelect: 'none',
          }}
        >
          {initials}
        </span>
      );
    }

    const iconColor = 'rgba(255, 255, 255, 0.9)';
    if (type === 'artist' || type === 'Artist') return <User size={iconSize} color={iconColor} />;
    if (type === 'playlist' || type === 'Playlist') return <ListMusic size={iconSize} color={iconColor} />;
    if (type === 'track') return <Music size={iconSize} color={iconColor} />;
    return <Disc size={iconSize} color={iconColor} />;
  };

  return (
    <div
      ref={wrapRef}
      className={`cover-art-wrapper ${className}`}
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        borderRadius,
        position: 'relative',
        overflow: 'hidden',
        background: bgGradient,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        boxShadow: size >= 40 ? '0 4px 14px rgba(0, 0, 0, 0.5)' : '0 1px 4px rgba(0, 0, 0, 0.25)',
        border: '1px solid rgba(255, 255, 255, 0.12)',
        flexShrink: 0,
        ...style,
      }}
    >
      {hasValidImage ? (
        <img
          src={shownSrc}
          alt={alt}
          loading="lazy"
          onError={() => {
            if (!ownImage) {
              setHealFailed(shownSrc);
              if (heal) needArt({ ...heal, broken: shownSrc });
              return;
            }
            setLoadFailed(true);
            if (src) onLoadError?.(src);
            // A picture that stopped loading is looked up again (the broken address is never fetched by the server)
            if (heal) needArt({ ...heal, broken: src || undefined });
          }}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
            borderRadius,
          }}
        />
      ) : (
        renderFallbackIcon()
      )}
    </div>
  );
};
