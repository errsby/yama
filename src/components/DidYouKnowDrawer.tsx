import React, { useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Disc3, ExternalLink, FolderOpen, Play, RefreshCw, Share2, User } from 'lucide-react';
import { CoverArt } from './CoverArt';
import { StudioOverlayDrawer, type OverlayViewportInsets } from './OverlaySystem';
import { badgeIcon, dykTone } from './DidYouKnowToast';
import { didYouKnowBadge, formatShareText, type DidYouKnowFact, type DidYouKnowSource } from '../services/didYouKnowService';
import type { Track } from '../types';

interface DidYouKnowDrawerProps {
  open: boolean;
  fact: DidYouKnowFact | null;
  loading?: boolean;
  canGoBack?: boolean;
  canGoForward?: boolean;
  historyPosition?: string;
  insets?: OverlayViewportInsets;
  locked?: boolean;
  /** As an Index subpage (Index › Did you know). */
  inline?: boolean;
  onClose: () => void;
  onNext: () => void;
  onBack?: () => void;
  onForward?: () => void;
  onOpenNode?: (nodeId: string) => void;
  onOpenArtist?: (artistName: string) => void;
  onOpenAlbum?: (albumName: string, artistName?: string) => void;
  onPlaySample?: (track: Track) => void;
}

function safeExternalUrl(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function sourceKindLabel(kind: DidYouKnowSource['kind']): string {
  switch (kind) {
    case 'library':
      return 'Library';
    case 'wikipedia':
      return 'Wikipedia';
    case 'musicbrainz':
      return 'MusicBrainz';
    case 'deezer':
      return 'Deezer';
    case 'discogs':
      return 'Discogs';
    case 'news':
      return 'News';
    case 'wikidata':
      return 'Wikidata';
    case 'rym':
      return 'Rate Your Music';
    case 'social':
      return 'Official';
    case 'web':
      return 'Web';
  }
}

export const DidYouKnowDrawer: React.FC<DidYouKnowDrawerProps> = ({
  open,
  fact,
  loading = false,
  canGoBack = false,
  canGoForward = false,
  historyPosition,
  insets,
  locked,
  inline = false,
  onClose,
  onNext,
  onBack,
  onForward,
  onOpenNode,
  onOpenArtist,
  onOpenAlbum,
  onPlaySample,
}) => {
  const [shareCopied, setShareCopied] = useState(false);

  if (!open || !fact) return null;

  const artType = fact.category === 'album' || fact.category === 'release' ? 'album' : fact.artistName ? 'artist' : 'folder';
  const links = fact.sources.filter(s => safeExternalUrl(s.url));
  const notes = fact.sources.filter(s => !safeExternalUrl(s.url));
  const published = fact.publishedAt && !Number.isNaN(Date.parse(fact.publishedAt))
    ? new Date(fact.publishedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : '';

  const handleShare = () => {
    const text = formatShareText(fact);
    navigator.clipboard.writeText(text).then(() => {
      setShareCopied(true);
      setTimeout(() => setShareCopied(false), 1800);
    }).catch(() => {});
  };

  const tone = dykTone(fact);
  const libraryActions = [
    fact.libraryNodeId && onOpenNode
      ? { key: 'crate', icon: <FolderOpen size={12} />, label: 'Crate', run: () => onOpenNode(fact.libraryNodeId!) }
      : null,
    fact.artistName && onOpenArtist
      ? { key: 'artist', icon: <User size={12} />, label: 'Artist', run: () => onOpenArtist(fact.artistName!) }
      : null,
    fact.albumName && onOpenAlbum
      ? { key: 'album', icon: <Disc3 size={12} />, label: 'Album', run: () => onOpenAlbum(fact.albumName!, fact.artistName) }
      : null,
    fact.previewTrack && onPlaySample
      ? { key: 'play', icon: <Play size={12} />, label: 'Play', run: () => onPlaySample(fact.previewTrack!) }
      : null,
  ].filter((a): a is { key: string; icon: React.ReactElement; label: string; run: () => void } => a !== null);
  const more = [fact.teaser, fact.details].filter(t => t && t !== fact.body);

  return (
    <StudioOverlayDrawer
      open={open}
      onClose={onClose}
      title={didYouKnowBadge(fact)}
      ariaLabel="Did You Know"
      insets={insets}
      locked={locked}
      inline={inline}
      className="dyk-panel"
      icon={<span className="dyk-panel-icon" style={{ color: tone }}>{badgeIcon(fact, 13)}</span>}
      headerActions={
        <>
          {historyPosition && <span className="dyk-panel-pos mono">{historyPosition}</span>}
          <button type="button" className="overlay-icon-btn" onClick={onBack} disabled={!canGoBack} title="Previous" aria-label="Previous">
            <ChevronLeft size={14} />
          </button>
          <button type="button" className="overlay-icon-btn" onClick={onForward} disabled={!canGoForward} title="Forward" aria-label="Forward">
            <ChevronRight size={14} />
          </button>
        </>
      }
      footer={
        <>
          <button type="button" className="dyk-panel-next" onClick={onNext} disabled={loading}>
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            <span>{loading ? 'Finding one…' : 'Another'}</span>
          </button>
          <button type="button" className="dyk-panel-quiet" onClick={handleShare} title="Copy it with its link">
            {shareCopied ? <Check size={12} /> : <Share2 size={12} />}
            <span>{shareCopied ? 'Copied' : 'Share'}</span>
          </button>
        </>
      }
    >
      <div className="dyk-panel-body" style={{ '--dyk-tone': tone } as React.CSSProperties}>
        {/* Subject: art, what it is, the headline */}
        <div className="dyk-panel-hero">
          <CoverArt
            id={`dyk-drawer-${fact.id}`}
            src={fact.imageUrl}
            alt={fact.subjectName || fact.title}
            size={44}
            type={artType}
            seed={fact.subjectName || fact.key}
            rounded={fact.category === 'artist' ? 'full' : 6}
          />
          <div className="dyk-panel-hero-text">
            <span className="dyk-panel-eyebrow">
              {fact.eyebrow}
              {published && <span className="dyk-panel-date"> · {published}</span>}
            </span>
            <h3 className="dyk-panel-title">{fact.title}</h3>
          </div>
        </div>

        {/* The fact, then why it's here */}
        <p className="dyk-panel-fact">{fact.body}</p>
        {fact.reason && (
          <p className="dyk-panel-why">
            <span className="dyk-panel-label">Why</span>
            {fact.reason.replace(/^because\s+/i, '').replace(/^./, c => c.toUpperCase())}
          </p>
        )}

        {more.length > 0 && <p className="dyk-panel-more">{more.join(' ')}</p>}

        {fact.highlights.length > 0 && (
          <div className="dyk-panel-chips">
            {fact.highlights.slice(0, 4).map((item, idx) => (
              <span key={`${fact.id}-hl-${idx}`} className="dyk-panel-chip">
                {item}
              </span>
            ))}
          </div>
        )}

        {libraryActions.length > 0 && (
          <div className="dyk-panel-section">
            <span className="dyk-panel-label">In your library</span>
            <div className="dyk-panel-actions">
              {libraryActions.map(a => (
                <button key={a.key} type="button" className="dyk-panel-action" onClick={a.run}>
                  {a.icon}
                  <span>{a.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {links.length > 0 && (
          <div className="dyk-panel-section">
            <span className="dyk-panel-label">Read more</span>
            <div className="dyk-panel-links">
              {links.map((source, idx) => (
                <a
                  key={`${fact.id}-src-${idx}`}
                  href={safeExternalUrl(source.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dyk-panel-link"
                >
                  <span className="dyk-panel-link-label">{source.label}</span>
                  {!source.label.toLowerCase().includes(sourceKindLabel(source.kind).toLowerCase()) && (
                    <span className="dyk-panel-link-kind">{sourceKindLabel(source.kind)}</span>
                  )}
                  <ExternalLink size={11} className="dyk-panel-link-ext" />
                </a>
              ))}
            </div>
          </div>
        )}

        {notes.length > 0 && (
          <p className="dyk-panel-foot">
            From {notes.map(n => n.label).join(' · ')}
          </p>
        )}
      </div>
    </StudioOverlayDrawer>
  );
};
