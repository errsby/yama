/**
 * Index › Settings › Playback: link Spotify and Apple Music, and choose which source plays first.
 * Shown only when Yama offers one of them (curator panel › Control › Playback); otherwise it doesn't
 * exist anywhere. Opened with the 'yama:open-playback' event (Settings › Accounts › Playback).
 */
import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowDown, ArrowUp, CheckCircle2, ExternalLink, Link2, Unlink } from 'lucide-react';
import { AsIndexSubpage } from './IndexSubpage';
import { PageRow, PageSection } from './PageShell';
import { confirmDialog } from './AppDialog';
import { SOURCE_LABELS, type ExternalSourceId, type SourceId } from '../services/playback/logic';
import { isLinked, offeredSources, setSourceOrder, usePlaybackSources } from '../services/playback/sources';
import { finishSpotifyLink, SPOTIFY_ACCOUNT_APPS_URL, startSpotifyLink, takeSpotifyCallback, unlinkSpotify } from '../services/playback/spotify';
import { appleAuthorizedHere, linkApple, unlinkApple } from '../services/playback/apple';
import './PlaybackSettings.css';

export const OPEN_PLAYBACK_EVENT = 'yama:open-playback';
export const openPlaybackSettings = () => window.dispatchEvent(new CustomEvent(OPEN_PLAYBACK_EVENT));

type Feedback = { ok: boolean; message: string } | null;
const FeedbackLine: React.FC<{ feedback: Feedback }> = ({ feedback }) =>
  feedback && (
    <div className={`page-feedback ${feedback.ok ? 'is-ok' : 'is-error'}`} role="status">
      {feedback.ok ? <CheckCircle2 size={12} /> : <AlertCircle size={12} />}
      <span>{feedback.message}</span>
    </div>
  );

// Spotify sent you back to /callback/spotify: take the code out of the address before the app routes
let spotifyCallback = takeSpotifyCallback();

/** Mounted once (main.tsx). Draws Settings › Playback when it's opened, and finishes a Spotify link. */
export const PlaybackSettingsHost: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<Feedback>(null);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_PLAYBACK_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PLAYBACK_EVENT, onOpen);
  }, []);

  useEffect(() => {
    // Once, even when effects run twice (React's strict mode)
    const params = spotifyCallback;
    spotifyCallback = null;
    if (!params || (!params.get('code') && !params.get('error'))) return;
    void finishSpotifyLink(params).then(result => {
      setNotice(result);
      // Let the app finish its first render, then show where the link is
      setTimeout(() => setOpen(true), 600);
    });
  }, []);

  return (
    <AsIndexSubpage id="playback" open={open} title="Playback" parent="settings" onClose={() => setOpen(false)}>
      <PlaybackSettings notice={notice} />
    </AsIndexSubpage>
  );
};

/** Settings › Accounts › Playback: the way in. Nothing when no other source is offered. */
export const PlaybackEntryRow: React.FC = () => {
  const s = usePlaybackSources();
  const offered = offeredSources(s);
  if (!offered.length) return null;
  const linked = offered.filter(p => isLinked(p, s)).map(p => SOURCE_LABELS[p]);
  return (
    <PageSection title="Playback" status={linked.length ? linked.join(' · ') : 'Deezer'} statusTone={linked.length ? 'on' : 'off'}>
      <PageRow title={`Play with ${offered.map(p => SOURCE_LABELS[p]).join(' or ')}`} description="Link accounts and choose what plays first.">
        <button type="button" className="ix-settings-btn" onClick={openPlaybackSettings}>
          <span>Open</span>
        </button>
      </PageRow>
    </PageSection>
  );
};

const PlaybackSettings: React.FC<{ notice: Feedback }> = ({ notice }) => {
  const s = usePlaybackSources();
  const offered = offeredSources(s);
  const [busy, setBusy] = useState<ExternalSourceId | null>(null);
  const [feedback, setFeedback] = useState<Partial<Record<ExternalSourceId, Feedback>>>({});
  const [appleHere, setAppleHere] = useState<boolean | null>(null);

  const appleLinked = isLinked('apple', s);
  useEffect(() => {
    if (!appleLinked) return setAppleHere(null);
    let live = true;
    void appleAuthorizedHere().then(v => live && setAppleHere(v));
    return () => {
      live = false;
    };
  }, [appleLinked]);

  if (!s.ready) return <div className="ix-settings pb-page"><p className="page-section-desc">Loading…</p></div>;
  if (!offered.length) {
    return (
      <div className="ix-settings pb-page">
        <PageSection title="Playback" description="Music plays from Deezer." />
      </div>
    );
  }

  const where = s.signedIn ? 'Saved to your account, for every device you sign in on.' : 'Saved in this browser only. Sign in to keep it with your account.';
  const order = s.order;
  const move = (src: SourceId, by: -1 | 1) => {
    const i = order.indexOf(src);
    const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setSourceOrder(next);
  };

  const say = (p: ExternalSourceId, f: Feedback) => setFeedback(prev => ({ ...prev, [p]: f }));

  const link = async (p: ExternalSourceId) => {
    setBusy(p);
    say(p, null);
    try {
      if (p === 'spotify') {
        await startSpotifyLink(); // leaves the page for Spotify
        return;
      }
      const result = await linkApple();
      say(p, result);
      if (result.ok) setAppleHere(true);
    } catch (err) {
      say(p, { ok: false, message: err instanceof Error ? err.message : 'That didn’t work. Try again.' });
    } finally {
      setBusy(null);
    }
  };

  const unlink = async (p: ExternalSourceId) => {
    const ok = await confirmDialog({
      title: `Unlink ${SOURCE_LABELS[p]}?`,
      message:
        p === 'spotify'
          ? 'Yama forgets your Spotify sign-in on every device. To take away Yama’s access on Spotify’s side too, remove it from your Spotify account’s apps.'
          : 'Yama signs out of Apple Music and forgets your sign-in on every device.',
      confirmLabel: 'Unlink',
      danger: true,
    });
    if (!ok) return;
    setBusy(p);
    try {
      if (p === 'spotify') await unlinkSpotify();
      else await unlinkApple();
      say(p, { ok: true, message: `${SOURCE_LABELS[p]} unlinked.` });
    } catch (err) {
      say(p, { ok: false, message: err instanceof Error ? err.message : 'That didn’t work. Try again.' });
    } finally {
      setBusy(null);
    }
  };

  const linkStatus = (p: ExternalSourceId) => {
    const l = s.links[p];
    if (!l) return 'Not linked';
    if (p === 'spotify') return `${l.name || 'Linked'}${l.plan ? ` · ${l.plan === 'premium' ? 'Premium' : l.plan === 'free' ? 'Free' : l.plan}` : ''}`;
    return 'Linked';
  };

  return (
    <div className="ix-settings pb-page">
      <FeedbackLine feedback={notice} />

      <PageSection title="Play from" description="Tracks play from the first source that has them. If one doesn’t, the next one is tried.">
        <ol className="pb-order" aria-label="Playback source order">
          {order.map((src, i) => {
            const usable = src === 'deezer' || isLinked(src, s);
            return (
              <li key={src} className={`pb-order-item${usable ? '' : ' is-unlinked'}`}>
                <span className="pb-order-num">{i + 1}</span>
                <span className="pb-order-name">{SOURCE_LABELS[src]}</span>
                <span className="pb-order-state">{src === 'deezer' ? 'Always on' : usable ? 'Linked' : 'Link to use'}</span>
                <span className="pb-order-moves">
                  <button type="button" className="pb-move" aria-label={`Move ${SOURCE_LABELS[src]} up`} disabled={i === 0} onClick={() => move(src, -1)}>
                    <ArrowUp size={12} />
                  </button>
                  <button type="button" className="pb-move" aria-label={`Move ${SOURCE_LABELS[src]} down`} disabled={i === order.length - 1} onClick={() => move(src, 1)}>
                    <ArrowDown size={12} />
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      </PageSection>

      {offered.includes('spotify') && (
        <PageSection title="Spotify" status={linkStatus('spotify')} statusTone={isLinked('spotify', s) ? 'on' : 'off'}>
          <PageRow
            title={isLinked('spotify', s) ? 'Linked' : 'Link Spotify'}
            description={
              s.links.spotify?.plan && s.links.spotify.plan !== 'premium'
                ? 'Spotify Premium is required to play here. Tracks play from your next source.'
                : 'Full tracks need Spotify Premium and a desktop browser.'
            }
          >
            {isLinked('spotify', s) ? (
              <button type="button" className="ix-settings-btn is-danger" disabled={busy === 'spotify'} onClick={() => void unlink('spotify')}>
                <Unlink size={12} />
                <span>Unlink</span>
              </button>
            ) : (
              <button type="button" className="ix-settings-btn is-primary" disabled={busy === 'spotify'} onClick={() => void link('spotify')}>
                <Link2 size={12} />
                <span>{busy === 'spotify' ? 'Opening Spotify…' : 'Link'}</span>
              </button>
            )}
          </PageRow>
          <FeedbackLine feedback={feedback.spotify ?? null} />
          {isLinked('spotify', s) && (
            <p className="page-section-desc pb-note">
              {where}{' '}
              <a href={SPOTIFY_ACCOUNT_APPS_URL} target="_blank" rel="noreferrer noopener">
                Spotify’s app access <ExternalLink size={10} />
              </a>
            </p>
          )}
        </PageSection>
      )}

      {offered.includes('apple') && (
        <PageSection title="Apple Music" status={linkStatus('apple')} statusTone={appleLinked ? 'on' : 'off'}>
          <PageRow
            title={appleLinked ? (appleHere === false ? 'Allow on this device' : 'Linked') : 'Link Apple Music'}
            description="Full tracks with an Apple Music subscription; 30-second previews without one."
          >
            {appleLinked && appleHere !== false ? (
              <button type="button" className="ix-settings-btn is-danger" disabled={busy === 'apple'} onClick={() => void unlink('apple')}>
                <Unlink size={12} />
                <span>Unlink</span>
              </button>
            ) : (
              <button type="button" className="ix-settings-btn is-primary" disabled={busy === 'apple'} onClick={() => void link('apple')}>
                <Link2 size={12} />
                <span>{busy === 'apple' ? 'Waiting for Apple…' : appleLinked ? 'Allow' : 'Link'}</span>
              </button>
            )}
          </PageRow>
          <FeedbackLine feedback={feedback.apple ?? null} />
          {appleLinked && (
            <p className="page-section-desc pb-note">
              {where}
              {appleHere === false && (
                <>
                  {' '}
                  <button type="button" className="pb-inline-btn" onClick={() => void unlink('apple')}>
                    Unlink instead
                  </button>
                </>
              )}
            </p>
          )}
        </PageSection>
      )}
    </div>
  );
};
