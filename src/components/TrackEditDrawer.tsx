import React, { useState, useEffect } from 'react';
import { trackArtNeed } from '../services/artHeal';
import type { RateScale, Track } from '../types';
import { fmtDuration } from '../utils';
import { updateTrack, deleteTrack, enrichTrackIsrc, fixTrackMetadata } from '../api';
import { CoverArt } from './CoverArt';
import { RatingControl } from './RatingControl';
import { confirmDialog } from './AppDialog';
import { isRated } from '../ratingUtils';
import { Sparkles, Share2, Check, Star, Flame, Clock, Tag, Plus } from 'lucide-react';
import { mod } from '../keyLabels';

interface Props {
  track: Track | null;
  isOpen: boolean;
  onClose: () => void;
  onTrackUpdated: () => void;
  onTrackDeleted: () => void;
  isDlinked?: boolean;
  isPlaying?: boolean;
  onPlay?: (track: Track) => void;
  onShareTrack?: (track: Track) => void;
  readOnly?: boolean;
  rateModeEnabled?: boolean;
  rateScale?: RateScale;
  availableTags?: string[];
  currentPlaybackSeconds?: number | null;
}

export const TrackEditDrawer: React.FC<Props> = ({
  track,
  isOpen,
  onClose,
  onTrackUpdated,
  onTrackDeleted,
  isDlinked,
  isPlaying,
  onPlay,
  onShareTrack,
  readOnly = false,
  rateModeEnabled = false,
  rateScale = '5stars',
  availableTags = [],
  currentPlaybackSeconds = null,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState<Partial<Track>>({});
  const [saving, setSaving] = useState(false);
  const [resolvingIsrc, setResolvingIsrc] = useState(false);
  const [fixingAll, setFixingAll] = useState(false);
  const [fixSuccessMsg, setFixSuccessMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState<number | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewTags, setReviewTags] = useState<string[]>([]);
  const [reviewStandout, setReviewStandout] = useState(false);
  const [customTagInput, setCustomTagInput] = useState('');
  const [savingReview, setSavingReview] = useState(false);
  const [reviewSavedMsg, setReviewSavedMsg] = useState(false);

  useEffect(() => {
    if (track) {
      setFormData({
        t: track.t,
        a: track.a,
        al: track.al,
        y: track.y,
        f: track.f,
        c: track.c,
        bc: track.bc,
        mb: track.mb,
        isrc: track.isrc,
        len: track.len,
        bpm: track.bpm,
        key: track.key,
        cover_url: track.cover_url || '',
      });
      setReviewRating(isRated(track.rating) ? track.rating : null);
      setReviewNotes(track.review_notes || '');
      setReviewTags(Array.isArray(track.review_tags) ? track.review_tags : []);
      setReviewStandout(Boolean(track.is_pick));
      setCustomTagInput('');
      setReviewSavedMsg(false);
      setIsEditing(false);
      setError(null);
      setFixSuccessMsg(null);
    }
  }, [track]);

  if (!isOpen || !track) return null;

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      await updateTrack(track.id, formData);
      setIsEditing(false);
      onTrackUpdated();
    } catch (err: any) {
      setError(err.message || 'Failed to save track');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const confirmed = await confirmDialog({
      title: `Delete "${track.t}"?`,
      message: 'This track will be removed from your library.',
      confirmLabel: 'Delete track',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await deleteTrack(track.id);
      onClose();
      onTrackDeleted();
    } catch (err: any) {
      setError(err.message || 'Failed to delete track');
    }
  };

  const handleResolveIsrc = async () => {
    setResolvingIsrc(true);
    setError(null);
    try {
      const res = await enrichTrackIsrc(track.id);
      if (res.updated) {
        onTrackUpdated();
      } else {
        setError('No verified ISRC found in digital music catalog for this track');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to resolve ISRC');
    } finally {
      setResolvingIsrc(false);
    }
  };

  const handleFixAllMetadata = async () => {
    setFixingAll(true);
    setError(null);
    setFixSuccessMsg(null);
    try {
      const res = await fixTrackMetadata(track.id);
      if (res.success && res.updatedFields.length > 0) {
        setFixSuccessMsg(`Updated: ${res.updatedFields.join(', ')}`);
        onTrackUpdated();
      } else if (res.success) {
        setFixSuccessMsg('Catalog checked — existing metadata is up to date');
      } else {
        setError(res.error || 'No catalog release found for this track');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to auto-fix track metadata');
    } finally {
      setFixingAll(false);
    }
  };

  const persistReviewPatch = async (patch: {
    rating?: number | null;
    review_notes?: string;
    review_tags?: string[];
    is_pick?: boolean;
  }) => {
    if (readOnly) return;
    setSavingReview(true);
    setError(null);
    try {
      await updateTrack(track.id, {
        ...patch,
        rated_at: new Date().toISOString(),
      });
      setReviewSavedMsg(true);
      setTimeout(() => setReviewSavedMsg(false), 1500);
      onTrackUpdated();
    } catch (err: any) {
      setError(err?.message || 'Failed to save review');
    } finally {
      setSavingReview(false);
    }
  };

  const handleToggleReviewTag = (tag: string) => {
    if (readOnly) return;
    const next = reviewTags.includes(tag)
      ? reviewTags.filter((t) => t !== tag)
      : [...reviewTags, tag];
    setReviewTags(next);
    persistReviewPatch({ review_tags: next });
  };

  const handleAddCustomReviewTag = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customTagInput.trim();
    if (!clean || readOnly) return;
    if (!reviewTags.includes(clean)) {
      const next = [...reviewTags, clean];
      setReviewTags(next);
      persistReviewPatch({ review_tags: next });
    }
    setCustomTagInput('');
  };

  const handleInsertPlaybackTimestamp = () => {
    if (typeof currentPlaybackSeconds !== 'number' || currentPlaybackSeconds <= 0) return;
    const stamp = `[${fmtDuration(currentPlaybackSeconds)}] `;
    setReviewNotes((prev) => {
      if (!prev.trim()) return stamp;
      return prev.endsWith('\n') || prev.endsWith(' ') ? `${prev}${stamp}` : `${prev}\n${stamp}`;
    });
  };

  return (
    <>
      <div className="ov on" onClick={onClose} />
      <aside className="sheet on" aria-label="Metadata">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, color: 'var(--mu)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Track Inspector
            </span>
            {readOnly && (
              <span
                style={{
                  fontSize: 10,
                  padding: '2px 7px',
                  borderRadius: 4,
                  background: 'rgba(239, 68, 68, 0.12)',
                  color: '#fca5a5',
                  border: '1px solid rgba(239, 68, 68, 0.25)',
                  fontWeight: 500,
                }}
              >
                Read-Only System Folder
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {onShareTrack && (
              <button
                type="button"
                onClick={() => onShareTrack(track)}
                style={{ padding: '2px 8px', display: 'flex', alignItems: 'center', gap: 4, fontSize: 11 }}
                title="Share track to streaming platforms"
              >
                <Share2 size={12} />
                <span>Share</span>
              </button>
            )}
            <button onClick={onClose} style={{ padding: '2px 8px' }}>
              Close
            </button>
          </div>
        </div>

        {error && (
          <div style={{ color: '#f87171', padding: '8px 0', fontSize: 12 }}>
            {error}
          </div>
        )}

        {fixSuccessMsg && (
          <div
            style={{
              color: '#86efac',
              background: 'rgba(34, 197, 94, 0.1)',
              border: '1px solid rgba(34, 197, 94, 0.25)',
              borderRadius: 6,
              padding: '6px 10px',
              margin: '8px 0',
              fontSize: 11.5,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <Check size={13} style={{ color: '#22c55e' }} />
            <span>{fixSuccessMsg}</span>
          </div>
        )}

        {!isEditing || readOnly ? (
          <>
            <div style={{ display: 'flex', gap: 14, alignItems: 'center', margin: '14px 0 16px' }}>
              <CoverArt
                src={track.cover_url}
                alt={track.t}
                size={64}
                type="album"
                seed={track.al || track.t || track.a}
                rounded={6}
                heal={trackArtNeed(track)}
              />
              <div style={{ minWidth: 0, overflow: 'hidden', flex: 1 }}>
                <h2 style={{ margin: '0 0 3px', fontSize: 17, color: '#fafafa', overflow: 'hidden', textOverflow: 'ellipsis' }}>{track.t}</h2>
                <div style={{ color: 'var(--mu)', fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {track.a}
                </div>
                <div style={{ color: 'var(--mu)', fontSize: 12, opacity: 0.8, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {track.al}
                </div>
              </div>
            </div>

            <dl>
              <dt>Release year</dt>
              <dd className="mono">{track.y || '—'}</dd>

              <dt>Format</dt>
              <dd className="mono">{track.f || '—'}</dd>

              <dt>Catalog no.</dt>
              <dd className="mono">{track.c || '—'}</dd>

              <dt>Barcode</dt>
              <dd className="mono">{track.bc || '—'}</dd>

              <dt>
                {track.mb && track.mb.startsWith('discogs-')
                  ? 'Discogs ID'
                  : track.mb && track.mb.startsWith('deezer-')
                  ? 'Deezer ID'
                  : 'Release MBID'}
              </dt>
              <dd className="mono" style={{ fontSize: 11 }}>
                {track.mb && track.mb !== '—' ? (
                  <a
                    href={
                      track.mb.startsWith('discogs-')
                        ? `https://www.discogs.com/release/${track.mb.replace('discogs-', '')}`
                        : track.mb.startsWith('deezer-')
                        ? `https://www.deezer.com/track/${track.mb.replace('deezer-', '')}`
                        : `https://musicbrainz.org/release/${track.mb}`
                    }
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: '#93c5fd', textDecoration: 'none' }}
                  >
                    {track.mb} ↗
                  </a>
                ) : (
                  '—'
                )}
              </dd>

              <dt>ISRC</dt>
              <dd className="mono" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span>{track.isrc || '—'}</span>
                {(!track.isrc || track.isrc === '—') && !readOnly && (
                  <button
                    type="button"
                    onClick={handleResolveIsrc}
                    disabled={resolvingIsrc}
                    style={{
                      fontSize: 10,
                      fontWeight: 600,
                      padding: '2px 8px',
                      background: 'rgba(255, 255, 255, 0.08)',
                      border: '1px solid rgba(255, 255, 255, 0.15)',
                      borderRadius: 4,
                      color: '#fafafa',
                      cursor: resolvingIsrc ? 'wait' : 'pointer',
                    }}
                  >
                    {resolvingIsrc ? 'Finding...' : 'Find ISRC'}
                  </button>
                )}
              </dd>

              <dt>Length</dt>
              <dd className="mono">{fmtDuration(track.len)}</dd>

              <dt>BPM</dt>
              <dd className="mono">{track.bpm || '—'}</dd>

              <dt>Key</dt>
              <dd className="mono">{track.key || '—'}</dd>
            </dl>

            {rateModeEnabled && (
              <div className="review-section-card" style={{ marginBottom: 14 }}>
                <div className="review-section-head">
                  <div className="review-section-label">
                    <Star size={13} style={{ color: '#fbbf24', fill: '#fbbf24' }} />
                    <span>Rating &amp; Notes</span>
                    {reviewSavedMsg && (
                      <span className="review-saved-pill">
                        <Check size={10} />
                        <span>Saved</span>
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={readOnly}
                    className={`rate-standout-btn ${reviewStandout ? 'is-standout' : ''}`}
                    style={{ padding: '2px 8px', fontSize: 11 }}
                    onClick={() => {
                      const next = !reviewStandout;
                      setReviewStandout(next);
                      persistReviewPatch({ is_pick: next });
                    }}
                    title="Flag as Standout"
                  >
                    <Flame size={11} fill={reviewStandout ? 'currentColor' : 'none'} />
                    <span>{reviewStandout ? 'Standout' : 'Mark Standout'}</span>
                  </button>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                  <RatingControl
                    rating={reviewRating}
                    scale={rateScale}
                    onChange={(next) => {
                      setReviewRating(next);
                      persistReviewPatch({ rating: next });
                    }}
                    size="md"
                    readOnly={readOnly}
                    showLabel={true}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 }}>
                  <span style={{ fontSize: 11, color: 'var(--mu)', fontWeight: 600 }}>Notes</span>
                  {!readOnly && typeof currentPlaybackSeconds === 'number' && currentPlaybackSeconds > 0 && (
                    <button
                      type="button"
                      className="review-micro-btn"
                      onClick={handleInsertPlaybackTimestamp}
                    >
                      <Clock size={10} />
                      <span>+ [{fmtDuration(currentPlaybackSeconds)}]</span>
                    </button>
                  )}
                </div>
                <textarea
                  className="review-notes-textarea"
                  rows={3}
                  disabled={readOnly}
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !readOnly) {
                      e.preventDefault();
                      persistReviewPatch({ review_notes: reviewNotes });
                    }
                  }}
                  placeholder={readOnly ? 'No review notes.' : mod('Track impressions, mix notes... (⌘↵ to save)')}
                />
                {!readOnly && (
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
                    <button
                      type="button"
                      className="p"
                      disabled={savingReview}
                      onClick={() => persistReviewPatch({ review_notes: reviewNotes })}
                      style={{ fontSize: 11, padding: '3px 10px' }}
                    >
                      {savingReview ? 'Saving...' : 'Save Note'}
                    </button>
                  </div>
                )}

                <div style={{ marginTop: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--mu)', marginBottom: 5 }}>
                    <Tag size={11} style={{ color: '#60a5fa' }} />
                    <span>Tags</span>
                  </div>
                  {(() => {
                    const chipTags = Array.from(new Set([...reviewTags, ...availableTags]));
                    if (chipTags.length === 0) return null;
                    return (
                      <div className="review-tags-grid">
                        {chipTags.map((tag) => {
                          const active = reviewTags.includes(tag);
                          return (
                            <button
                              key={tag}
                              type="button"
                              disabled={readOnly}
                              className={`review-tag-chip ${active ? 'is-active' : ''}`}
                              onClick={() => handleToggleReviewTag(tag)}
                            >
                              {tag}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()}
                  {!readOnly && (
                    <form onSubmit={handleAddCustomReviewTag} className="review-custom-tag-row">
                      <input
                        type="text"
                        value={customTagInput}
                        onChange={(e) => setCustomTagInput(e.target.value)}
                        placeholder="Custom tag..."
                        className="review-custom-tag-input"
                      />
                      <button
                        type="submit"
                        disabled={!customTagInput.trim()}
                        className="review-custom-tag-btn"
                      >
                        <Plus size={11} />
                      </button>
                    </form>
                  )}
                </div>
              </div>
            )}

            <div style={{ marginTop: 'auto', paddingTop: 20, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {!readOnly && (
                <button
                  type="button"
                  className="p"
                  onClick={handleFixAllMetadata}
                  disabled={fixingAll}
                  style={{
                    background: 'linear-gradient(135deg, #1e3a5f 0%, #1e293b 100%)',
                    border: '1px solid #38bdf8',
                    color: '#e0f2fe',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                  title="Search catalogs to fill missing year, album, ISRC, BPM, barcode and cover art"
                >
                  <Sparkles size={14} style={{ color: '#38bdf8' }} />
                  <span>{fixingAll ? 'Fixing All Metadata...' : 'Fix All Metadata'}</span>
                </button>
              )}

              {!readOnly && (
                <button className="p" onClick={() => setIsEditing(true)}>
                  Edit Metadata
                </button>
              )}

              {onShareTrack && (
                <button
                  type="button"
                  onClick={() => onShareTrack(track)}
                  style={{ display: 'flex', alignItems: 'center', gap: 5 }}
                >
                  <Share2 size={13} />
                  <span>Share</span>
                </button>
              )}

              {!readOnly && (
                <button className="danger" onClick={handleDelete}>
                  Delete Track
                </button>
              )}
            </div>
          </>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14 }}>
            <h3 style={{ margin: 0, fontSize: 15 }}>Edit Track Details</h3>

            <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '8px 10px', background: 'rgba(255, 255, 255, 0.03)', borderRadius: 6, border: '1px solid var(--bd)' }}>
              <CoverArt
                src={formData.cover_url}
                alt={formData.t}
                size={48}
                type="album"
                seed={formData.al || formData.t || formData.a}
                rounded={6}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <span style={{ fontSize: 11, color: 'var(--mu)', display: 'block', marginBottom: 4 }}>
                  Cover Image URL
                </span>
                <input
                  type="url"
                  placeholder="https://..."
                  value={formData.cover_url || ''}
                  onChange={e => setFormData({ ...formData, cover_url: e.target.value })}
                  style={{ width: '100%', fontSize: 12, padding: '4px 8px' }}
                />
              </div>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
              Track Title
              <input
                type="text"
                value={formData.t || ''}
                onChange={e => setFormData({ ...formData, t: e.target.value })}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
              Artist
              <input
                type="text"
                value={formData.a || ''}
                onChange={e => setFormData({ ...formData, a: e.target.value })}
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
              Album
              <input
                type="text"
                value={formData.al || ''}
                onChange={e => setFormData({ ...formData, al: e.target.value })}
              />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
                Release Year
                <input
                  type="number"
                  value={formData.y || 0}
                  onChange={e => setFormData({ ...formData, y: parseInt(e.target.value, 10) || 0 })}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
                Format
                <input
                  type="text"
                  value={formData.f || ''}
                  onChange={e => setFormData({ ...formData, f: e.target.value })}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
                Catalog No.
                <input
                  type="text"
                  value={formData.c || ''}
                  onChange={e => setFormData({ ...formData, c: e.target.value })}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
                Barcode
                <input
                  type="text"
                  value={formData.bc || ''}
                  onChange={e => setFormData({ ...formData, bc: e.target.value })}
                />
              </label>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
              MBID
              <input
                type="text"
                value={formData.mb || ''}
                onChange={e => setFormData({ ...formData, mb: e.target.value })}
              />
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
                ISRC
                <input
                  type="text"
                  value={formData.isrc || ''}
                  onChange={e => setFormData({ ...formData, isrc: e.target.value })}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
                Length (seconds)
                <input
                  type="number"
                  value={formData.len || 0}
                  onChange={e => setFormData({ ...formData, len: parseInt(e.target.value, 10) || 0 })}
                />
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
                BPM
                <input
                  type="number"
                  value={formData.bpm || 0}
                  onChange={e => setFormData({ ...formData, bpm: parseInt(e.target.value, 10) || 0 })}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--mu)' }}>
                Musical Key
                <input
                  type="text"
                  placeholder="e.g. Am, C, F#m"
                  value={formData.key || ''}
                  onChange={e => setFormData({ ...formData, key: e.target.value })}
                />
              </label>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button className="p" disabled={saving} onClick={handleSave}>
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
              <button disabled={saving} onClick={() => setIsEditing(false)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </aside>
    </>
  );
};
