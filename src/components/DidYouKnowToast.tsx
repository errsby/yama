import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Disc3, Newspaper, RefreshCw, Sparkles, User, X } from 'lucide-react';
import { didYouKnowBadge, type DidYouKnowFact } from '../services/didYouKnowService';
import type { OverlayNotificationItem } from './OverlaySystem';

/** How long a card stays up before it slips away on its own (paused while hovered or the tab is hidden). */
export const DYK_CARD_LIFETIME_MS = 24_000;

interface CreateDidYouKnowNotificationParams {
  fact: DidYouKnowFact;
  loading?: boolean;
  onExpand: () => void;
  onNext: () => void;
  onDismiss: () => void;
  /** The card ran out of time without being touched. */
  onExpire: () => void;
}

export function badgeIcon(fact: DidYouKnowFact, size = 12): React.ReactNode {
  switch (fact.category) {
    case 'news':
      return <Newspaper size={size} />;
    case 'release':
      return <Disc3 size={size} />;
    case 'person':
    case 'artist':
      return <User size={size} />;
    case 'connection':
      return <BookOpen size={size} />;
    default:
      return <Sparkles size={size} />;
  }
}

/** One accent per kind of card, so a glance tells news from a library fact. */
export function dykTone(fact: DidYouKnowFact): string {
  switch (fact.category) {
    case 'news':
      return '#f3a87b';
    case 'release':
      return '#a78bfa';
    case 'person':
    case 'artist':
      return '#38bdf8';
    case 'taste':
    case 'milestone':
      return '#34d399';
    default:
      return '#fbbf24';
  }
}

const RING_R = 10;
const RING_C = 2 * Math.PI * RING_R;

interface DidYouKnowCardProps {
  fact: DidYouKnowFact;
  loading: boolean;
  lifetimeMs: number;
  onExpand: () => void;
  onNext: () => void;
  onDismiss: () => void;
  onExpire: () => void;
}

/**
 * The compact card: slides in, counts down on a ring around its icon, and slides out when time is up.
 * Hovering or focusing it (or hiding the tab) holds the clock.
 */
export const DidYouKnowCard: React.FC<DidYouKnowCardProps> = ({ fact, loading, lifetimeMs, onExpand, onNext, onDismiss, onExpire }) => {
  const [held, setHeld] = useState(false);
  const [tabHidden, setTabHidden] = useState(() => typeof document !== 'undefined' && document.hidden);
  const [leaving, setLeaving] = useState<null | 'expire' | 'dismiss'>(null);
  const remainingRef = useRef(lifetimeMs);
  const paused = held || tabHidden || loading || leaving !== null;

  useEffect(() => {
    const onVis = () => setTabHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // The clock: runs only while nothing holds it
  useEffect(() => {
    if (paused) return;
    const started = performance.now();
    const timer = window.setTimeout(() => setLeaving('expire'), Math.max(0, remainingRef.current));
    return () => {
      window.clearTimeout(timer);
      remainingRef.current -= performance.now() - started;
    };
  }, [paused]);

  // Slide out, then tell the app
  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => (leaving === 'expire' ? onExpire() : onDismiss()), 240);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving]);

  const tone = dykTone(fact);
  return (
    <aside
      className={`dyk-card${leaving ? ' is-leaving' : ''}${paused ? ' is-paused' : ''}`}
      style={{ '--dyk-tone': tone, '--dyk-life': `${lifetimeMs}ms` } as React.CSSProperties}
      role="status"
      aria-live="polite"
      aria-label={`${didYouKnowBadge(fact)}: ${fact.title}`}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false);
      }}
    >
      <button type="button" className="dyk-card-main" onClick={onExpand} title="Open">
        <span className="dyk-ring" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 26 26">
            <circle className="dyk-ring-track" cx="13" cy="13" r={RING_R} />
            <circle
              className="dyk-ring-fill"
              cx="13"
              cy="13"
              r={RING_R}
              style={{ strokeDasharray: RING_C, '--dyk-ring-c': RING_C } as React.CSSProperties}
            />
          </svg>
          <span className="dyk-ring-icon">{badgeIcon(fact, 11)}</span>
        </span>
        <span className="dyk-card-text">
          <span className="dyk-card-kicker">{didYouKnowBadge(fact)}</span>
          <span className="dyk-card-title">{fact.title}</span>
          <span className="dyk-card-body">{fact.body}</span>
          {fact.reason && <span className="dyk-card-why">{fact.reason}</span>}
        </span>
      </button>
      <span className="dyk-card-actions">
        <button
          type="button"
          className="dyk-card-btn"
          onClick={onNext}
          disabled={loading}
          title="Another one"
          aria-label="Another one"
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
        </button>
        <button
          type="button"
          className="dyk-card-btn"
          onClick={() => setLeaving('dismiss')}
          title="Not now"
          aria-label="Dismiss"
        >
          <X size={12} />
        </button>
      </span>
    </aside>
  );
};

export function createDidYouKnowNotification({
  fact,
  loading = false,
  onExpand,
  onNext,
  onDismiss,
  onExpire,
}: CreateDidYouKnowNotificationParams): OverlayNotificationItem {
  return {
    id: `dyk-${fact.id}`,
    kind: 'did-you-know',
    badge: didYouKnowBadge(fact),
    title: fact.title,
    body: fact.body,
    onExpand,
    onDismiss,
    // Keyed by the fact, so a new fact starts a fresh card and a fresh clock
    render: () => (
      <DidYouKnowCard
        key={fact.id}
        fact={fact}
        loading={loading}
        lifetimeMs={DYK_CARD_LIFETIME_MS}
        onExpand={onExpand}
        onNext={onNext}
        onDismiss={onDismiss}
        onExpire={onExpire}
      />
    ),
  };
}
