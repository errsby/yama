import React, { useState, useEffect, useMemo } from 'react';
import { nodeArtNeed } from '../services/artHeal';
import {
  X,
  Star,
  Sparkles,
  Copy,
  Check,
  Flame,
  Tag,
  Plus,
  BarChart3,
  FileText,
  Sliders,
  Play,
} from 'lucide-react';
import type { LibraryNode, RateScale, Track } from '../types';
import { updateNode } from '../api';
import { CoverArt } from './CoverArt';
import { RatingControl } from './RatingControl';
import {
  REVIEW_CRITERIA_DEFS,
  computeContainerReviewStats,
  computeCriteriaAverage,
  formatRatingShort,
  generateReviewMarkdown,
  getRatingTier,
  isRated,
  toScaleValue,
  fromScaleValue,
} from '../ratingUtils';
import { mod } from '../keyLabels';

interface Props {
  node: LibraryNode | null;
  parentArtist?: string;
  isOpen: boolean;
  onClose: () => void;
  onUpdated: () => void;
  scale: RateScale;
  availableTags?: string[];
  showCriteria?: boolean;
  readOnly?: boolean;
  onPlayTrack?: (track: Track) => void;
  onInspectTrack?: (track: Track) => void;
}

export const ReviewDrawer: React.FC<Props> = ({
  node,
  parentArtist,
  isOpen,
  onClose,
  onUpdated,
  scale,
  availableTags = [],
  showCriteria = true,
  readOnly = false,
  onPlayTrack,
  onInspectTrack,
}) => {
  const [rating, setRating] = useState<number | null>(null);
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [criteria, setCriteria] = useState<Record<string, number>>({});
  const [customTag, setCustomTag] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (node) {
      setRating(isRated(node.rating) ? node.rating : null);
      setNotes(node.review_notes || '');
      setTags(Array.isArray(node.review_tags) ? node.review_tags : []);
      setCriteria(node.review_criteria && typeof node.review_criteria === 'object' ? { ...node.review_criteria } : {});
      setCustomTag('');
      setError(null);
      setSavedNotice(false);
    }
  }, [node]);

  const stats = useMemo(() => (node ? computeContainerReviewStats(node) : null), [node]);
  const criteriaAvg = useMemo(() => computeCriteriaAverage(criteria), [criteria]);

  if (!isOpen || !node || !stats) return null;

  const maxBucket = Math.max(1, ...stats.distribution);
  const coverSrc =
    node.type === 'Folder' || node.type === 'Playlist'
      ? node.cover_url || null
      : node.cover_url || node.tracks?.[0]?.cover_url || null;

  const persistUpdate = async (patch: {
    rating?: number | null;
    review_notes?: string;
    review_tags?: string[];
    review_criteria?: Record<string, number>;
  }) => {
    if (readOnly) return;
    setSaving(true);
    setError(null);
    try {
      await updateNode(node.id, {
        ...patch,
        rated_at: new Date().toISOString(),
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1600);
      onUpdated();
    } catch (err: any) {
      setError(err?.message || 'Failed to save review');
    } finally {
      setSaving(false);
    }
  };

  const handleRatingChange = (next: number | null) => {
    setRating(next);
    persistUpdate({ rating: next });
  };

  const handleSaveNotes = () => {
    persistUpdate({
      rating,
      review_notes: notes,
      review_tags: tags,
      review_criteria: criteria,
    });
  };

  const toggleTag = (tag: string) => {
    if (readOnly) return;
    const nextTags = tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
    setTags(nextTags);
    persistUpdate({ review_tags: nextTags });
  };

  const handleAddCustomTag = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customTag.trim();
    if (!clean || readOnly) return;
    if (!tags.includes(clean)) {
      const nextTags = [...tags, clean];
      setTags(nextTags);
      persistUpdate({ review_tags: nextTags });
    }
    setCustomTag('');
  };

  const handleCriterionChange = (key: string, canonicalVal: number) => {
    if (readOnly) return;
    const next = { ...criteria, [key]: canonicalVal };
    setCriteria(next);
    persistUpdate({ review_criteria: next });
  };

  const handleClearCriterion = (key: string) => {
    if (readOnly) return;
    const next = { ...criteria };
    delete next[key];
    setCriteria(next);
    persistUpdate({ review_criteria: next });
  };

  const handleCopyMarkdown = () => {
    const mergedNode: LibraryNode = {
      ...node,
      rating,
      review_notes: notes,
      review_tags: tags,
      review_criteria: criteria,
    };
    const md = generateReviewMarkdown(mergedNode, scale, parentArtist);
    navigator.clipboard.writeText(md);
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 1800);
  };

  const tier = getRatingTier(isRated(rating) ? rating : stats.avgRating);
  const wordCount = notes.trim() ? notes.trim().split(/\s+/).length : 0;

  return (
    <>
      <div className="ov on" onClick={onClose} />
      <aside className="sheet on review-drawer-sheet" aria-label="Release & Crate Review">
        {/* Top bar */}
        <div className="review-drawer-topbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Star size={14} style={{ color: '#fbbf24', fill: '#fbbf24' }} />
            <span className="review-drawer-kicker">Rate Mode · Review</span>
            {savedNotice && (
              <span className="review-saved-pill">
                <Check size={10} />
                <span>Saved</span>
              </span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="review-md-btn"
              onClick={handleCopyMarkdown}
              title="Copy formatted review as Markdown"
            >
              {copiedMd ? <Check size={12} style={{ color: '#4ade80' }} /> : <Copy size={12} />}
              <span>{copiedMd ? 'Copied MD' : 'Copy MD'}</span>
            </button>
            <button type="button" onClick={onClose} style={{ padding: '3px 8px', fontSize: 12 }}>
              <X size={13} />
            </button>
          </div>
        </div>

        {error && (
          <div style={{ color: '#f87171', fontSize: 12, padding: '8px 0' }}>{error}</div>
        )}

        {/* Header summary */}
        <div className="review-drawer-hero">
          <CoverArt
            id={node.id}
            src={coverSrc}
            alt={node.name}
            size={64}
            type={node.type === 'Artist' ? 'artist' : node.type === 'Folder' ? 'folder' : node.type === 'Playlist' ? 'playlist' : 'album'}
            seed={node.name}
            rounded={node.type === 'Artist' ? 'full' : 8}
            heal={nodeArtNeed(node)}
          />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
              <span className="active-hero-badge">{node.type.toUpperCase()}</span>
              {readOnly && (
                <span className="review-readonly-badge">Read-Only</span>
              )}
              {(isRated(rating) || stats.avgRating !== null) && (
                <span
                  className="review-tier-badge"
                  style={{ color: tier.color, background: tier.bg, borderColor: tier.border }}
                >
                  {tier.label}
                </span>
              )}
            </div>
            <h2 className="review-drawer-title" title={node.name}>{node.name}</h2>
            <div className="review-drawer-sub">
              {parentArtist ? `${parentArtist} · ` : ''}
              {stats.totalCount} track{stats.totalCount === 1 ? '' : 's'}
              {stats.ratedCount > 0 ? ` · ${stats.ratedCount} rated` : ''}
            </div>
          </div>
        </div>

        {/* Overall Rating Card */}
        <div className="review-section-card">
          <div className="review-section-head">
            <div className="review-section-label">
              <Sparkles size={13} style={{ color: '#fbbf24' }} />
              <span>Overall {node.type} Score</span>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {!readOnly && stats.avgRating !== null && (
                <button
                  type="button"
                  className="review-micro-btn"
                  onClick={() => handleRatingChange(stats.avgRating)}
                  title="Set container score to average of rated tracks"
                >
                  Use Track Avg ({formatRatingShort(stats.avgRating, scale)})
                </button>
              )}
              {!readOnly && showCriteria && criteriaAvg !== null && (
                <button
                  type="button"
                  className="review-micro-btn"
                  onClick={() => handleRatingChange(criteriaAvg)}
                  title="Set container score to average of criteria breakdown"
                >
                  Use Criteria ({formatRatingShort(criteriaAvg, scale)})
                </button>
              )}
            </div>
          </div>

          <div className="review-overall-rating-row">
            <RatingControl
              rating={rating}
              fallbackRating={stats.avgRating}
              scale={scale}
              onChange={handleRatingChange}
              size="lg"
              readOnly={readOnly}
              showLabel={true}
            />
            {!isRated(rating) && stats.avgRating !== null && (
              <span className="review-fallback-hint">Showing track average (click to set override)</span>
            )}
          </div>
        </div>

        {/* Telemetry & Rating Distribution */}
        {stats.totalCount > 0 && (
          <div className="review-section-card">
            <div className="review-section-head">
              <div className="review-section-label">
                <BarChart3 size={13} style={{ color: '#38bdf8' }} />
                <span>Track Telemetry</span>
              </div>
              <span className="mono" style={{ fontSize: 11, color: '#a1a1aa' }}>
                {stats.ratedCount}/{stats.totalCount} rated · {stats.standoutCount} standout{stats.standoutCount === 1 ? '' : 's'}
              </span>
            </div>

            <div className="review-telemetry-grid">
              <div className="review-stat-box">
                <span className="review-stat-val mono">
                  {stats.avgRating !== null ? formatRatingShort(stats.avgRating, scale) : '—'}
                </span>
                <span className="review-stat-lbl">Track Avg</span>
              </div>
              <div className="review-stat-box">
                <span className="review-stat-val mono">{stats.standoutCount}</span>
                <span className="review-stat-lbl">Standouts</span>
              </div>
              <div className="review-stat-box">
                <span className="review-stat-val mono">{stats.notesCount}</span>
                <span className="review-stat-lbl">Track Notes</span>
              </div>
            </div>

            {/* 5-bucket rating distribution */}
            <div className="review-dist-wrap" title="Track score distribution (low → high)">
              {['0–20', '21–40', '41–60', '61–80', '81–100'].map((rangeLbl, idx) => {
                const count = stats.distribution[idx] ?? 0;
                const pct = Math.round((count / maxBucket) * 100);
                const bucketColors = ['#f87171', '#a1a1aa', '#38bdf8', '#4ade80', '#fbbf24'];
                return (
                  <div key={rangeLbl} className="review-dist-col">
                    <div className="review-dist-bar-bg">
                      <div
                        className="review-dist-bar-fill"
                        style={{
                          height: count > 0 ? `${Math.max(16, pct)}%` : '3px',
                          background: count > 0 ? bucketColors[idx] : 'rgba(255, 255, 255, 0.08)',
                        }}
                      />
                    </div>
                    <span className="review-dist-count mono">{count}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Criteria Breakdown */}
        {showCriteria && (
          <div className="review-section-card">
            <div className="review-section-head">
              <div className="review-section-label">
                <Sliders size={13} style={{ color: '#a78bfa' }} />
                <span>Criteria Breakdown</span>
              </div>
              {criteriaAvg !== null && (
                <span className="mono" style={{ fontSize: 11, color: '#c4b5fd' }}>
                  Avg: {formatRatingShort(criteriaAvg, scale)}
                </span>
              )}
            </div>

            <div className="review-criteria-list">
              {REVIEW_CRITERIA_DEFS.map((def) => {
                const rawVal = criteria[def.key];
                const hasVal = typeof rawVal === 'number' && !isNaN(rawVal);
                const maxVal = scale === '5stars' ? 5 : scale === '10pt' ? 10 : 100;
                const stepVal = scale === '5stars' ? 0.5 : scale === '10pt' ? 0.5 : 1;
                const sliderVal = hasVal ? toScaleValue(rawVal, scale) : 0;

                return (
                  <div key={def.key} className="review-criterion-row">
                    <div className="review-criterion-top">
                      <span className="review-criterion-name">{def.label}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="mono review-criterion-val">
                          {hasVal ? formatRatingShort(rawVal, scale) : '—'}
                        </span>
                        {!readOnly && hasVal && (
                          <button
                            type="button"
                            className="review-criterion-clear"
                            onClick={() => handleClearCriterion(def.key)}
                            title="Clear criterion"
                          >
                            <X size={10} />
                          </button>
                        )}
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={maxVal}
                      step={stepVal}
                      disabled={readOnly}
                      value={sliderVal}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (!isNaN(v)) {
                          const canonical =
                            scale === '5stars' && v === 0
                              ? 0
                              : fromScaleValue(v, scale);
                          handleCriterionChange(def.key, canonical);
                        }
                      }}
                      className="review-criterion-slider"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Standouts / Top Rated Tracks */}
        {stats.topStandouts.length > 0 && (
          <div className="review-section-card">
            <div className="review-section-head">
              <div className="review-section-label">
                <Flame size={13} style={{ color: '#fb923c' }} />
                <span>{stats.standoutCount > 0 ? 'Standouts' : 'Top Rated Tracks'}</span>
              </div>
            </div>
            <div className="review-standouts-list">
              {stats.topStandouts.slice(0, 6).map((tr) => (
                <div
                  key={tr.id}
                  className="review-standout-item"
                  onClick={() => onInspectTrack?.(tr)}
                  title="Click to inspect track"
                >
                  {onPlayTrack && (
                    <button
                      type="button"
                      className="review-standout-play"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPlayTrack(tr);
                      }}
                      title="Play track"
                    >
                      <Play size={10} fill="currentColor" />
                    </button>
                  )}
                  <span className="review-standout-title">{tr.t}</span>
                  {isRated(tr.rating) && (
                    <span className="mono review-standout-score">
                      {formatRatingShort(tr.rating, scale)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Notes */}
        <div className="review-section-card">
          <div className="review-section-head">
            <div className="review-section-label">
              <FileText size={13} style={{ color: '#34d399' }} />
              <span>Notes</span>
            </div>
            <span className="mono" style={{ fontSize: 10.5, color: '#71717a' }}>
              {wordCount} word{wordCount === 1 ? '' : 's'}
            </span>
          </div>
          <textarea
            className="review-notes-textarea"
            rows={5}
            disabled={readOnly}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !readOnly) {
                e.preventDefault();
                handleSaveNotes();
              }
            }}
            placeholder={
              readOnly
                ? 'No review notes recorded.'
                : mod('Write impressions, pressing notes, mix observations, or listening context... (⌘↵ to save)')
            }
          />
          {!readOnly && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}>
              <button
                type="button"
                className="p"
                disabled={saving}
                onClick={handleSaveNotes}
                style={{ fontSize: 11.5, padding: '4px 12px' }}
              >
                {saving ? 'Saving...' : 'Save Notes'}
              </button>
            </div>
          )}
        </div>

        {/* Vibe / Review Tags */}
        <div className="review-section-card">
          <div className="review-section-head">
            <div className="review-section-label">
              <Tag size={13} style={{ color: '#60a5fa' }} />
              <span>Review Tags</span>
            </div>
          </div>

          {(() => {
            const chipTags = Array.from(new Set([...tags, ...availableTags]));
            if (chipTags.length === 0) {
              return (
                <div style={{ fontSize: 11, color: '#71717a', marginBottom: 4 }}>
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
            <form onSubmit={handleAddCustomTag} className="review-custom-tag-row">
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
      </aside>
    </>
  );
};
