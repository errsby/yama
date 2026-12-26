/**
 * Index › Share "…": one page for sharing a track, album or artist.
 *   Send to friends     in-app, to people you can send to (signed in, social on); see social/SendAndInbox
 *   Share outside Yama  copy the text, or a link to a streaming service, catalogue or a universal link
 * Open it with openShareModal(target, focus) from services/shareStore; "Send to…" entries open it on friends.
 * It has no parent page, so Back (and Done) return to the Index home.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, Share2 } from 'lucide-react';
import { CoverArt } from './CoverArt';
import { resolveShareLinksApi } from '../api';
import { getShareRequest, useShareRequest, type ShareFocus, type ShareTarget } from '../services/shareStore';
import { SendToFriends, sendSubjectFor } from './social/SendAndInbox';
import { useSocialMode } from './social/socialMode';
import { livePath } from '../services/live';
import './ShareModal.css';

export type { ShareTarget } from '../services/shareStore';

interface Props {
  target: ShareTarget;
  focus: ShareFocus;
  /** Leaves the page: back to the Index home. */
  onDone: () => void;
}

interface PlatformDef {
  id: string;
  name: string;
  note: string;
  getUrl: (t: ShareTarget) => string;
}

const KIND: Record<ShareTarget['type'], string> = { track: 'Track', album: 'Album', artist: 'Artist', event: 'Show' };

/** The Share page's title in the Index header. */
export function sharePageTitle(): string {
  const t = getShareRequest()?.target;
  return t ? `Share “${t.title}”` : 'Share';
}

/** Index › Share: whatever was opened last; a new item starts the page fresh. */
export const SharePage: React.FC<{ onDone: () => void }> = ({ onDone }) => {
  const req = useShareRequest();
  if (!req) return <p className="shm-hint shm-pad">Choose Share or Send on a track, album or artist.</p>;
  if (req.target.type === 'event') return <ShareShow key={req.seq} target={req.target} focus={req.focus} onDone={onDone} />;
  return <ShareBody key={req.seq} target={req.target} focus={req.focus} onDone={onDone} />;
};

/** A show: send it to friends, or share its page on Yama. Music services have nothing to link to. */
const ShareShow: React.FC<Props> = ({ target, focus, onDone }) => {
  const social = useSocialMode();
  const [copied, setCopied] = useState(false);
  const url = `${window.location.origin}${livePath(target.eventId || '')}`;
  const text = [target.title, target.when, target.album].filter(Boolean).join(' · ');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {}
  };
  return (
    <div className="shm" aria-label={`Share ${target.title}`}>
      <div className="shm-head">
        <CoverArt src={target.cover_url} alt="" size={44} type="artist" seed={target.title} rounded={6} />
        <div className="shm-id">
          <h2 className="shm-title">{target.title}</h2>
          <div className="shm-sub">{[target.when, target.album].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      <div className="shm-body">
        <section className="shm-sec" aria-label="Send to friends">
          <h3 className="shm-sec-title">Send to friends</h3>
          {social.signedIn === true && !social.offline ? (
            <SendToFriends subject={sendSubjectFor(target)} autoFocus={focus === 'friends'} />
          ) : (
            <p className="shm-hint">{social.signedIn ? 'Your social features are off. Turn them on in Settings › Privacy to send shows.' : 'Sign in to send this to friends on Yama.'}</p>
          )}
        </section>
        <section className="shm-sec" aria-label="Share outside Yama">
          <h3 className="shm-sec-title">Share outside Yama</h3>
          <ul className="shm-links">
            <li className="shm-link">
              <span className="shm-link-name">Link</span>
              <span className="shm-link-note">Opens this show in Yama</span>
              <button type="button" className={`shm-icon-btn${copied ? ' is-done' : ''}`} onClick={() => void copy()} title="Copy link" aria-label="Copy link">
                {copied ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </li>
          </ul>
          <p className="shm-hint">Who’s going isn’t part of the link.</p>
        </section>
      </div>
      <div className="shm-foot">
        {typeof navigator !== 'undefined' && Boolean(navigator.share) && (
          <button type="button" className="ix-settings-btn" onClick={() => void navigator.share({ title: target.title, text, url }).catch(() => {})}>
            <Share2 size={12} /> More…
          </button>
        )}
        <span className="shm-foot-gap" />
        <button type="button" className="ix-settings-btn is-primary" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
};

const ShareBody: React.FC<Props> = ({ target, focus, onDone }) => {
  const isOpen = true;
  const onClose = onDone;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [resolvedLinks, setResolvedLinks] = useState<Record<string, string>>({});
  const [isResolving, setIsResolving] = useState(false);
  const social = useSocialMode();
  const socialOn = social.signedIn === true && !social.offline;
  const closeRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  // Read through a ref: re-subscribing on each new onClose can drop the listener mid-event
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!isOpen) return;
    // Esc leaves the page, but only while you're in it (the Index keeps it while collapsed)
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !rootRef.current?.contains(document.activeElement)) return;
      e.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen]);

  // Opened from "Share": nothing to type, so start on Done (friends focus themselves)
  useEffect(() => {
    if (isOpen && (focus === 'links' || !socialOn)) closeRef.current?.focus();
  }, [isOpen, focus, socialOn]);

  useEffect(() => {
    if (!isOpen || !target) {
      setResolvedLinks({});
      setIsResolving(false);
      return;
    }
    let isMounted = true;
    setIsResolving(true);
    resolveShareLinksApi({
      type: target.type as 'track' | 'album' | 'artist',
      title: target.title,
      artist: target.artist,
      album: target.album,
      isrc: target.isrc,
      mb: target.mb,
    })
      .then(res => {
        if (!isMounted) return;
        setIsResolving(false);
        if (res) {
          const map: Record<string, string> = {};
          if (res.universal) map.universal = res.universal;
          if (res.spotify) map.spotify = res.spotify;
          if (res.apple) map.apple = res.apple;
          if (res.deezer) map.deezer = res.deezer;
          if (res.ytmusic) map.ytmusic = res.ytmusic;
          if (res.youtube) map.youtube = res.youtube;
          if (res.discogs) map.discogs = res.discogs;
          if (res.musicbrainz) map.musicbrainz = res.musicbrainz;
          setResolvedLinks(map);
        }
      })
      .catch(() => {
        if (isMounted) setIsResolving(false);
      });
    return () => {
      isMounted = false;
    };
  }, [isOpen, target]);

  const searchQuery = target.type === 'artist' ? target.title : `${target.artist || ''} ${target.title}`.trim();

  const formattedShareText =
    target.type === 'artist'
      ? target.title
      : target.type === 'album'
        ? `${target.artist ? `${target.artist} — ` : ''}${target.title}${target.year ? ` (${target.year})` : ''}`
        : `${target.artist ? `${target.artist} — ` : ''}${target.title}${target.album ? ` (${target.album})` : ''}`;

  const platforms: PlatformDef[] = [
    // Universal link (Songlink/Albumlink) is only applicable for tracks and albums, never artists
    ...(target.type !== 'artist'
      ? [
          {
            id: 'universal',
            name: 'Universal link',
            note: 'Every service',
            getUrl: (t: ShareTarget) => {
              if (resolvedLinks.universal) return resolvedLinks.universal;
              if (t.mb && t.mb.startsWith('deezer-')) {
                const did = t.mb.replace('deezer-', '');
                return t.type === 'album' ? `https://album.link/d/${did}` : `https://song.link/d/${did}`;
              }
              return '';
            },
          },
        ]
      : []),
    { id: 'spotify', name: 'Spotify', note: 'Streaming', getUrl: () => resolvedLinks.spotify || `https://open.spotify.com/search/${encodeURIComponent(searchQuery)}` },
    { id: 'apple', name: 'Apple Music', note: 'Streaming', getUrl: () => resolvedLinks.apple || `https://music.apple.com/search?term=${encodeURIComponent(searchQuery)}` },
    {
      id: 'deezer',
      name: 'Deezer',
      note: 'Streaming',
      getUrl: t => {
        if (resolvedLinks.deezer) return resolvedLinks.deezer;
        if (t.mb && t.mb.startsWith('deezer-')) {
          const did = t.mb.replace('deezer-', '');
          return t.type === 'album' ? `https://www.deezer.com/album/${did}` : `https://www.deezer.com/track/${did}`;
        }
        return `https://www.deezer.com/search/${encodeURIComponent(searchQuery)}`;
      },
    },
    { id: 'ytmusic', name: 'YouTube Music', note: 'Streaming', getUrl: () => resolvedLinks.ytmusic || `https://music.youtube.com/search?q=${encodeURIComponent(searchQuery)}` },
    { id: 'youtube', name: 'YouTube', note: 'Video', getUrl: () => resolvedLinks.youtube || `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery)}` },
    {
      id: 'discogs',
      name: 'Discogs',
      note: 'Catalogue',
      getUrl: t => {
        if (resolvedLinks.discogs) return resolvedLinks.discogs;
        if (t.mb && t.mb.startsWith('discogs-')) return `https://www.discogs.com/release/${t.mb.replace('discogs-', '')}`;
        return `https://www.discogs.com/search/?q=${encodeURIComponent(searchQuery)}&type=${t.type === 'artist' ? 'artist' : t.type === 'album' ? 'master' : 'release'}`;
      },
    },
    {
      id: 'musicbrainz',
      name: 'MusicBrainz',
      note: 'Catalogue',
      getUrl: t => {
        if (resolvedLinks.musicbrainz) return resolvedLinks.musicbrainz;
        if (t.mb && /^[0-9a-f-]{36}$/i.test(t.mb)) {
          if (t.type === 'artist') return `https://musicbrainz.org/artist/${t.mb}`;
          if (t.type === 'album') return `https://musicbrainz.org/release/${t.mb}`;
          return `https://musicbrainz.org/recording/${t.mb}`;
        }
        return `https://musicbrainz.org/search?query=${encodeURIComponent(searchQuery)}&type=${t.type === 'artist' ? 'artist' : t.type === 'album' ? 'release' : 'recording'}`;
      },
    },
  ];

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // clipboard refused: nothing to undo
    }
  };

  const canNativeShare = typeof navigator !== 'undefined' && Boolean(navigator.share);
  const handleNativeShare = async () => {
    if (!canNativeShare) return;
    try {
      const topUrl =
        target.type === 'artist'
          ? resolvedLinks.spotify || resolvedLinks.apple || resolvedLinks.deezer || platforms[0]?.getUrl(target) || ''
          : resolvedLinks.universal || platforms[0]?.getUrl(target) || '';
      await navigator.share({ title: target.title, text: formattedShareText, url: topUrl });
    } catch {}
  };

  const sub = [KIND[target.type], target.type !== 'artist' ? target.artist : '', target.album && target.album !== target.title ? target.album : '']
    .filter(Boolean)
    .join(' · ');

  return (
    <div ref={rootRef} className="shm" aria-label={`Share ${target.title}`}>
        <div className="shm-head">
          <CoverArt
            src={target.cover_url}
            alt=""
            size={44}
            type={target.type === 'artist' ? 'artist' : 'album'}
            seed={target.album || target.title || target.artist}
            rounded={target.type === 'artist' ? 'full' : 6}
            heal={target.type === 'artist' ? { kind: 'artist', artist: target.title } : target.artist ? { kind: 'album', artist: target.artist, album: target.album || target.title } : null}
          />
          <div className="shm-id">
            <h2 className="shm-title">{target.title}</h2>
            <div className="shm-sub">{sub}</div>
          </div>
        </div>

        <div className="shm-body">
          <section className="shm-sec" aria-label="Send to friends">
            <h3 className="shm-sec-title">Send to friends</h3>
            {socialOn ? (
              <SendToFriends subject={sendSubjectFor(target)} autoFocus={focus === 'friends'} />
            ) : social.signedIn === true ? (
              <p className="shm-hint">Your social features are off. Turn them on in Settings › Privacy to send music.</p>
            ) : social.signedIn === false ? (
              <p className="shm-hint">Sign in to send this to friends on Yama.</p>
            ) : (
              <p className="shm-hint">Loading…</p>
            )}
          </section>

          <section className="shm-sec" aria-label="Share outside Yama">
            <h3 className="shm-sec-title">
              Share outside Yama
              {isResolving && (
                <span className="shm-resolving">
                  <Loader2 size={10} className="spin" /> Finding direct links
                </span>
              )}
            </h3>
            <ul className="shm-links">
              {platforms.map(p => {
                const resolvedUrl = resolvedLinks[p.id];
                const url = resolvedUrl || p.getUrl(target);
                const isCopied = copiedId === p.id;
                const isDirect = Boolean(resolvedUrl && !resolvedUrl.includes('/search'));
                return (
                  <li key={p.id} className={`shm-link${url ? '' : ' is-off'}`}>
                    <span className="shm-link-name">{p.name}</span>
                    <span className="shm-link-note">{url ? (isDirect ? 'Direct link' : p.id === 'universal' ? p.note : `${p.note} · search`) : isResolving ? 'Looking…' : 'No match yet'}</span>
                    <button
                      type="button"
                      className={`shm-icon-btn${isCopied ? ' is-done' : ''}`}
                      disabled={!url}
                      onClick={() => url && handleCopy(p.id, url)}
                      title={url ? `Copy ${p.name} link` : 'Link not available yet'}
                      aria-label={`Copy ${p.name} link`}
                    >
                      {isCopied ? <Check size={13} /> : <Copy size={13} />}
                    </button>
                    {url ? (
                      <a className="shm-icon-btn" href={url} target="_blank" rel="noreferrer" title={`Open in ${p.name}`} aria-label={`Open in ${p.name}`}>
                        <ExternalLink size={13} />
                      </a>
                    ) : (
                      <span className="shm-icon-btn is-off" aria-hidden="true">
                        <ExternalLink size={13} />
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <div className="shm-foot">
          <button type="button" className="ix-settings-btn" onClick={() => handleCopy('text', formattedShareText)} title="Copy the title and artist">
            {copiedId === 'text' ? <Check size={12} /> : <Copy size={12} />} {copiedId === 'text' ? 'Copied' : 'Copy text'}
          </button>
          {canNativeShare && (
            <button type="button" className="ix-settings-btn" onClick={handleNativeShare}>
              <Share2 size={12} /> More…
            </button>
          )}
          <span className="shm-foot-gap" />
          <button ref={closeRef} type="button" className="ix-settings-btn is-primary" onClick={onClose} title="Back to the Index (Esc)">
            Done
          </button>
        </div>
    </div>
  );
};
