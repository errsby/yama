import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Star, X } from 'lucide-react';
import type { RateScale } from '../types';
import {
  fromScaleValue,
  toScaleValue,
  formatRatingCompact,
  formatRatingShort,
  getRatingTier,
  isRated,
} from '../ratingUtils';

interface Props {
  rating?: number | null;
  /** Optional computed fallback (e.g. average of track ratings) shown dimmed when manual rating is null */
  fallbackRating?: number | null;
  scale: RateScale;
  onChange?: (nextRating: number | null) => void;
  size?: 'compact' | 'md' | 'lg';
  /** 'inline' shows 5 stars in 5stars mode; 'pill' shows a compact clickable badge that opens a portaled picker */
  variant?: 'inline' | 'pill';
  readOnly?: boolean;
  showLabel?: boolean;
}

export const RatingControl: React.FC<Props> = ({
  rating,
  fallbackRating,
  scale,
  onChange,
  size = 'compact',
  variant = 'inline',
  readOnly = false,
  showLabel = false,
}) => {
  const [hoverStars, setHoverStars] = useState<number | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [draftNum, setDraftNum] = useState('');
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const hasExplicit = isRated(rating);
  const effectiveRating = hasExplicit ? rating : isRated(fallbackRating) ? fallbackRating : null;
  const isFallback = !hasExplicit && isRated(fallbackRating);
  const tier = getRatingTier(effectiveRating);

  // Position portaled popover cleanly inside viewport bounds
  useLayoutEffect(() => {
    if (!popoverOpen || !triggerRef.current) return;

    const updatePosition = () => {
      if (!triggerRef.current) return;
      const rect = triggerRef.current.getBoundingClientRect();
      const popRect = popoverRef.current?.getBoundingClientRect();
      const popW = popRect?.width || (scale === '5stars' ? 166 : 192);
      const popH = popRect?.height || (scale === '5stars' ? 42 : 66);
      const pad = 8;

      let left = rect.left;
      if (left + popW > window.innerWidth - pad) {
        left = rect.right - popW;
      }
      left = Math.max(pad, Math.min(window.innerWidth - popW - pad, left));

      let top = rect.bottom + 6;
      if (top + popH > window.innerHeight - pad && rect.top - popH - 6 >= pad) {
        top = rect.top - popH - 6;
      }
      top = Math.max(pad, Math.min(window.innerHeight - popH - pad, top));

      setCoords({ top: Math.round(top), left: Math.round(left) });
    };

    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
    };
  }, [popoverOpen, scale]);

  useEffect(() => {
    if (!popoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setPopoverOpen(false);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setPopoverOpen(false);
      }
    };
    const handleScroll = (e: Event) => {
      if (popoverRef.current?.contains(e.target as Node)) return;
      setPopoverOpen(false);
    };

    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc, true);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc, true);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [popoverOpen]);

  useEffect(() => {
    if (popoverOpen && scale !== '5stars') {
      setDraftNum(
        hasExplicit
          ? String(toScaleValue(rating as number, scale))
          : isFallback
            ? String(toScaleValue(fallbackRating as number, scale))
            : ''
      );
      setIsScrubbing(false);
    }
  }, [popoverOpen, hasExplicit, isFallback, rating, fallbackRating, scale]);

  const renderStarStrip = (starSize: number) => {
    const currentStars = effectiveRating !== null ? toScaleValue(effectiveRating, '5stars') : 0;
    const displayStars = hoverStars !== null ? hoverStars : currentStars;

    const handleStarPointerMove = (idx: number, e: React.MouseEvent<HTMLButtonElement>) => {
      if (readOnly) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const isLeftHalf = e.clientX - rect.left < rect.width / 2;
      setHoverStars(idx + (isLeftHalf ? 0.5 : 1));
    };

    const handleStarClick = (idx: number, e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (readOnly || !onChange) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const isLeftHalf = e.clientX - rect.left < rect.width / 2;
      const chosenStars = idx + (isLeftHalf ? 0.5 : 1);
      const nextCanonical = fromScaleValue(chosenStars, '5stars');
      if (hasExplicit && Math.abs((rating as number) - nextCanonical) < 1) {
        onChange(null);
      } else {
        onChange(nextCanonical);
      }
      if (variant === 'pill') {
        setPopoverOpen(false);
      }
    };

    return (
      <div className="rate-stars-row" onMouseLeave={() => setHoverStars(null)}>
        {[0, 1, 2, 3, 4].map((idx) => {
          const fillRatio = Math.max(0, Math.min(1, displayStars - idx));
          const isFull = fillRatio >= 1;
          const isHalf = fillRatio >= 0.5 && fillRatio < 1;
          const activeColor = isFallback && hoverStars === null ? '#71717a' : '#fbbf24';

          return (
            <button
              key={idx}
              type="button"
              className="rate-star-btn"
              disabled={readOnly}
              onMouseMove={(e) => handleStarPointerMove(idx, e)}
              onClick={(e) => handleStarClick(idx, e)}
              aria-label={`Rate ${idx + 1} stars`}
            >
              <Star
                size={starSize}
                strokeWidth={1.75}
                style={{ color: 'rgba(255, 255, 255, 0.18)' }}
              />
              {(isFull || isHalf) && (
                <span
                  className="rate-star-fill"
                  style={{ width: isFull ? '100%' : '50%' }}
                >
                  <Star
                    size={starSize}
                    strokeWidth={1.75}
                    fill={activeColor}
                    style={{ color: activeColor }}
                  />
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  };

  // 1. Inline 5-Star Interactive Control
  if (scale === '5stars' && variant === 'inline') {
    const starSize = size === 'compact' ? 12 : size === 'md' ? 14 : 16;

    return (
      <div
        className={`rate-stars-wrap size-${size} ${isFallback ? 'is-fallback' : ''} ${readOnly ? 'is-readonly' : ''}`}
        onClick={(e) => e.stopPropagation()}
        title={
          effectiveRating !== null
            ? `${isFallback ? 'Track Avg: ' : ''}${formatRatingShort(effectiveRating, '5stars')}${!readOnly ? ' · Click to rate (re-click to clear)' : ''}`
            : readOnly
              ? 'Unrated'
              : 'Click to rate (supports half-stars)'
        }
      >
        {renderStarStrip(starSize)}

        {(showLabel || (size !== 'compact' && effectiveRating !== null)) && (
          <span
            className="rate-stars-label mono"
            style={{ color: isFallback ? '#71717a' : hasExplicit ? tier.color : '#71717a' }}
          >
            {effectiveRating !== null
              ? `${isFallback ? 'avg ' : ''}${formatRatingCompact(effectiveRating, '5stars')}`
              : '—'}
          </span>
        )}
      </div>
    );
  }

  // 2. Pill Trigger + Minimal Portaled Popover
  const maxVal = scale === '10pt' ? 10 : 100;
  const stepVal = scale === '10pt' ? 0.5 : 1;

  const parsedDraft = parseFloat(draftNum);
  const hasDraftNum = draftNum.trim() !== '' && !isNaN(parsedDraft);
  const liveScaleVal = hasDraftNum
    ? Math.max(0, Math.min(maxVal, parsedDraft))
    : effectiveRating !== null
      ? toScaleValue(effectiveRating, scale)
      : 0;
  const liveCanonical = hasDraftNum
    ? fromScaleValue(liveScaleVal, scale)
    : effectiveRating;
  const liveTier = getRatingTier(liveCanonical);
  const fillPct = Math.max(0, Math.min(100, (liveScaleVal / maxVal) * 100));

  const commitDraft = (closeAfter = true) => {
    if (!onChange) return;
    const trimmed = draftNum.trim();
    if (!trimmed) {
      onChange(null);
      if (closeAfter) setPopoverOpen(false);
      return;
    }
    const parsed = parseFloat(trimmed);
    if (!isNaN(parsed)) {
      onChange(fromScaleValue(parsed, scale));
    }
    if (closeAfter) setPopoverOpen(false);
  };

  return (
    <div
      className={`rate-num-wrap size-${size}`}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`rate-num-pill mono ${hasExplicit ? 'has-rating' : ''} ${isFallback ? 'is-fallback' : ''} ${popoverOpen ? 'is-open' : ''}`}
        disabled={readOnly}
        onClick={(e) => {
          e.stopPropagation();
          if (!readOnly) setPopoverOpen((prev) => !prev);
        }}
        style={
          hasExplicit
            ? {
                color: tier.color,
                background: tier.bg,
                borderColor: tier.border,
              }
            : undefined
        }
        title={
          effectiveRating !== null
            ? `${isFallback ? 'Track Avg: ' : ''}${formatRatingShort(effectiveRating, scale)}${!readOnly ? ' · Click to edit rating' : ''}`
            : readOnly
              ? 'Unrated'
              : scale === '5stars'
                ? 'Click to rate'
                : `Click to set ${scale === '10pt' ? '0–10' : '0–100'} rating`
        }
      >
        {scale === '5stars' ? (
          <>
            <Star
              size={11}
              fill={hasExplicit ? tier.color : 'none'}
              style={{ color: hasExplicit ? tier.color : '#a1a1aa' }}
            />
            <span>{effectiveRating !== null ? formatRatingCompact(effectiveRating, '5stars') : '—'}</span>
          </>
        ) : effectiveRating !== null ? (
          <>
            {isFallback && <span className="rate-avg-prefix">avg </span>}
            <span>{formatRatingCompact(effectiveRating, scale)}</span>
            {showLabel && <span className="rate-scale-denom">/{maxVal}</span>}
          </>
        ) : (
          <span className="rate-unrated-dash">—</span>
        )}
      </button>

      {popoverOpen && !readOnly && createPortal(
        <div
          ref={popoverRef}
          className="rate-score-popover studio-glass-panel"
          style={{
            position: 'fixed',
            top: `${coords.top}px`,
            left: `${coords.left}px`,
            zIndex: 10050,
            width: scale === '5stars' ? '166px' : '192px',
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {scale === '5stars' ? (
            <div className="rate-pop-minimal-stars">
              {renderStarStrip(16)}
              {hasExplicit && (
                <button
                  type="button"
                  className="rate-pop-clear-icon"
                  onClick={() => {
                    onChange?.(null);
                    setPopoverOpen(false);
                  }}
                  title="Clear rating"
                  aria-label="Clear rating"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          ) : (
            <div className="rate-pop-minimal-slider">
              <div className="rate-pop-score-row">
                <form
                  className="rate-pop-score-edit"
                  onSubmit={(e) => {
                    e.preventDefault();
                    commitDraft(true);
                  }}
                >
                  <input
                    ref={inputRef}
                    type="number"
                    min={0}
                    max={maxVal}
                    step={scale === '10pt' ? '0.1' : '1'}
                    value={draftNum}
                    onChange={(e) => setDraftNum(e.target.value)}
                    onBlur={() => {
                      if (!isScrubbing && draftNum.trim() !== '' && !isNaN(parseFloat(draftNum))) {
                        const prevVal = hasExplicit ? toScaleValue(rating as number, scale) : null;
                        if (prevVal !== parseFloat(draftNum)) {
                          commitDraft(false);
                        }
                      }
                    }}
                    placeholder="—"
                    className="rate-pop-inline-num mono"
                    style={{ color: hasDraftNum || hasExplicit ? liveTier.color : '#a1a1aa' }}
                    aria-label={`Score out of ${maxVal}`}
                  />
                  <span className="rate-pop-denom mono">/{maxVal}</span>
                </form>

                {hasExplicit && (
                  <button
                    type="button"
                    className="rate-pop-clear-icon"
                    onClick={() => {
                      onChange?.(null);
                      setPopoverOpen(false);
                    }}
                    title="Clear rating"
                    aria-label="Clear rating"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>

              <div className="rate-scrubber-track">
                <div className="rate-scrubber-rail" />
                <div
                  className="rate-scrubber-fill"
                  style={{
                    width: `${fillPct}%`,
                    background: hasDraftNum || hasExplicit ? liveTier.color : 'rgba(255, 255, 255, 0.7)',
                  }}
                />
                <div
                  className="rate-scrubber-thumb"
                  style={{
                    left: `${fillPct}%`,
                    background: hasDraftNum || hasExplicit ? liveTier.color : '#ffffff',
                  }}
                />
                <input
                  type="range"
                  min={0}
                  max={maxVal}
                  step={stepVal}
                  value={liveScaleVal}
                  onMouseDown={() => setIsScrubbing(true)}
                  onTouchStart={() => setIsScrubbing(true)}
                  onChange={(e) => {
                    setDraftNum(e.target.value);
                  }}
                  onMouseUp={(e) => {
                    setIsScrubbing(false);
                    const val = parseFloat((e.target as HTMLInputElement).value);
                    if (!isNaN(val)) {
                      onChange?.(fromScaleValue(val, scale));
                    }
                  }}
                  onTouchEnd={(e) => {
                    setIsScrubbing(false);
                    const val = parseFloat((e.target as HTMLInputElement).value);
                    if (!isNaN(val)) {
                      onChange?.(fromScaleValue(val, scale));
                    }
                  }}
                  onKeyUp={(e) => {
                    if (e.key.startsWith('Arrow')) {
                      const val = parseFloat((e.target as HTMLInputElement).value);
                      if (!isNaN(val)) {
                        onChange?.(fromScaleValue(val, scale));
                      }
                    }
                  }}
                  className="rate-scrubber-input"
                  aria-label="Rating slider"
                />
              </div>
            </div>
          )}
        </div>,
        document.body
      )}
    </div>
  );
};
