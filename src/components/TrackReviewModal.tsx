import React, { useState, useEffect } from 'react';
import { trackArtNeed } from '../services/artHeal';
import { openReportProblem } from '../services/reportProblem';
import { trackDetailsNeed, useHealed, withHealedDetails } from '../services/smartHeal';
import { X, Flame, Clock, Plus, Check, Send } from 'lucide-react';
import type { RateScale, Track } from '../types';
import { updateTrack } from '../api';
import { CoverArt } from './CoverArt';
import { FollowFaces, GapChips, WhoToAsk } from './social/SocialPieces';
import { trackScopeFor, usePageSocial } from './social/pageSocial';
import { useSocialOn, useSocialOnPages } from './social/socialMode';
import { openShareModal } from '../services/shareStore';
import { RatingControl } from './RatingControl';
import { isRated } from '../ratingUtils';
import { fmtDuration } from '../utils';
import { mod } from '../keyLabels';
import './TrackReviewModal.css';

interface Props {
  track: Track | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdated: () => void;
  scale: RateScale;
  /** Signed in: show ratings from people you follow. */
  signedIn?: boolean;
  availableTags?: string[];
  readOnly?: boolean;
  /** Current playback time in seconds if this track is playing */
  currentPlaybackSeconds?: number | null;
}

export const TrackReviewModal: React.FC<Props> = ({
  track,
  isOpen,
  onClose,
  onUpdated,
  scale,
  signedIn = false,
  availableTags = [],
  readOnly = false,
  currentPlaybackSeconds,
}) => {
  const socialOn = useSocialOn() && signedIn;
  const [rating, setRating] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [isStandout, setIsStandout] = useState(false);
  const [customTag, setCustomTag] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (track) {
      setRating(isRated(track.rating) ? track.rating : null);
      setNotes(track.review_notes || '');
      setTags(Array.isArray(track.review_tags) ? track.review_tags : []);
      setIsStandout(Boolean(track.is_pick));
      setCustomTag('');
      setError(null);
    }
  }, [track]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      // The friends' ratings list closes first
      if (e.key === 'Escape' && document.querySelector('.fr-pop')) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc, true);
    return () => window.removeEventListener('keydown', handleEsc, true);
  }, [isOpen, onClose]);

  // A blank year or length shows what smart healing found (asked for while the window is open)
  useHealed([trackDetailsNeed(track)], isOpen);
  const shown = track ? withHealedDetails(track) : null;

  if (!isOpen || !track || !shown) return null;

  const handleSave = async () => {
    if (readOnly) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateTrack(track.id, {
        rating,
        review_notes: notes,
        review_tags: tags,
        is_pick: isStandout,
        rated_at: new Date().toISOString(),
      });
      onUpdated();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save track review');
    } finally {
      setSaving(false);
    }
  };

  const toggleTag = (tag: string) => {
    if (readOnly) return;
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customTag.trim();
    if (!clean || readOnly) return;
    if (!tags.includes(clean)) {
      setTags((prev) => [...prev, clean]);
    }
    setCustomTag('');
  };

  const handleInsertTimestamp = () => {
    if (typeof currentPlaybackSeconds !== 'number' || isNaN(currentPlaybackSeconds)) return;
    const stamp = `[${fmtDuration(currentPlaybackSeconds)}] `;
    setNotes((prev) => {
      if (!prev.trim()) return stamp;
      return prev.endsWith('\n') || prev.endsWith(' ') ? `${prev}${stamp}` : `${prev}\n${stamp}`;
    });
  };

  return (
    <>
      <div className="ov on" onClick={onClose} style={{ zIndex: 10010 }} />
      <div
        className="dlg on track-review-modal trm"
        role="dialog"
        aria-label="Track Review & Notes"
        style={{ zIndex: 10011 }}
      >
        <div className="track-review-modal-head">
          <div className="trm-id">
            <CoverArt
              id={track.id}
              src={track.cover_url}
              alt={track.t}
              size={56}
              type="album"
              seed={track.al || track.t || track.a}
              rounded={6}
              heal={trackArtNeed(track)}
            />
            <div style={{ minWidth: 0 }}>
              <div className="track-review-modal-title">{track.t}</div>
              <div className="track-review-modal-sub">
                {track.a} {track.al ? `· ${track.al}` : ''}
              </div>
              <div className="trm-meta">
                {[shown.y > 0 ? String(shown.y) : '', shown.len > 0 ? fmtDuration(shown.len) : '', track.f && track.f !== '—' ? track.f : '']
                  .filter(Boolean)
                  .join(' · ')}
                <button
                  type="button"
                  className="trm-report"
                  onClick={() => void openReportProblem({ type: 'track', name: track.t, artist: track.a, album: track.al || undefined, cover: track.cover_url || undefined }, Boolean(signedIn))}
                >
                  Report a problem
                </button>
                <button
                  type="button"
                  className="trm-report trm-send"
                  title={socialOn ? 'Send to a friend or copy a link' : 'Copy a link'}
                  onClick={() => {
                    // Share is an Index page: close this window so it shows
                    onClose();
                    openShareModal(
                      { type: 'track', title: track.t, artist: track.a || undefined, album: track.al || undefined, cover_url: track.cover_url || undefined, isrc: track.isrc, mb: track.mb },
                      socialOn ? 'friends' : 'links'
                    );
                  }}
                >
                  <Send size={11} aria-hidden="true" /> {socialOn ? 'Share or send' : 'Share'}
                </button>
              </div>
            </div>
          </div>
          <button type="button" className="trm-close" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        {error && (
          <div style={{ color: '#f87171', fontSize: 12, marginBottom: 10 }}>{error}</div>
        )}

        {/* Rating + Standout Row */}
        <div className="trm-h">
          <h3>Rating</h3>
        </div>
        <div className="track-review-score-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <RatingControl
              rating={rating}
              scale={scale}
              onChange={(next) => setRating(next)}
              size="lg"
              readOnly={readOnly}
              showLabel={true}
            />
          </div>

          <button
            type="button"
            disabled={readOnly}
            className={`rate-standout-btn ${isStandout ? 'is-standout' : ''}`}
            onClick={() => setIsStandout((prev) => !prev)}
            title="Flag as Standout / Key Track"
          >
            <Flame size={13} fill={isStandout ? 'currentColor' : 'none'} />
            <span>{isStandout ? 'Standout' : 'Mark as Standout'}</span>
          </button>
        </div>

        <TrackPeople track={track} scale={scale} signedIn={signedIn} />

        {/* Notes with optional timestamp button */}
        <div className="trm-sec">
          <div className="trm-h">
            <h3>Notes</h3>
            {!readOnly && typeof currentPlaybackSeconds === 'number' && currentPlaybackSeconds > 0 && (
              <button
                type="button"
                className="review-micro-btn"
                onClick={handleInsertTimestamp}
                title="Insert current playback timestamp into notes"
              >
                <Clock size={11} />
                <span>+ Insert [{fmtDuration(currentPlaybackSeconds)}]</span>
              </button>
            )}
          </div>
          <textarea
            className="review-notes-textarea"
            rows={4}
            autoFocus={!readOnly}
            disabled={readOnly}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !readOnly) {
                e.preventDefault();
                handleSave();
              }
            }}
            placeholder={mod('Jot down mix notes, standout moments, transitions, or listening thoughts... (⌘↵ to save)')}
          />
        </div>

        {/* Review Tags */}
        <div className="trm-sec">
          <div className="trm-h">
            <h3>Tags</h3>
          </div>
          {(() => {
            const chipTags = Array.from(new Set([...tags, ...availableTags]));
            if (chipTags.length === 0) {
              return (
                <div style={{ fontSize: 11, color: '#71717a', marginBottom: 6 }}>
                  No tags yet. Create custom tags below — previously used tags will appear here.
                </div>
              );
            }
            return (
              <div className="review-tags-grid">
                {chipTags.map((tag) => {
                  const active = tags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      disabled={readOnly}
                      className={`review-tag-chip ${active ? 'is-active' : ''}`}
                      onClick={() => toggleTag(tag)}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            );
          })()}
          {!readOnly && (
            <form onSubmit={handleAddTag} className="review-custom-tag-row">
              <input
                type="text"
                value={customTag}
                onChange={(e) => setCustomTag(e.target.value)}
                placeholder="Add custom tag..."
                className="review-custom-tag-input"
              />
              <button
                type="submit"
                disabled={!customTag.trim()}
                className="review-custom-tag-btn"
              >
                <Plus size={12} />
                <span>Add</span>
              </button>
            </form>
          )}
        </div>

        <div className="trm-actions">
          <button type="button" onClick={onClose} disabled={saving}>
            {readOnly ? 'Close' : 'Cancel'}
          </button>
          {!readOnly && (
            <button type="button" className="p" onClick={handleSave} disabled={saving}>
              <Check size={13} />
              <span>{saving ? 'Saving...' : 'Save Review'}</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
};

/** The people you follow on this track: faces and their average, gaps with yours, who to ask. */
const TrackPeople: React.FC<{ track: Track; scale: RateScale; signedIn: boolean }> = ({ track, scale, signedIn }) => {
  const on = useSocialOnPages() && signedIn;
  const scope = React.useMemo(() => (on ? trackScopeFor(track) : null), [on, track.t, track.a, track.isrc, track.mb]); // eslint-disable-line react-hooks/exhaustive-deps
  const data = usePageSocial(scope, Boolean(scope));
  if (!data || (!data.ratings?.count && !data.gaps.length && !data.ask.length)) return null;
  return (
    <div className="track-review-friends">
      <FollowFaces ratings={data.ratings} scale={scale} />
      <GapChips gaps={data.gaps} scale={scale} />
      <WhoToAsk ask={data.ask} />
    </div>
  );
};
