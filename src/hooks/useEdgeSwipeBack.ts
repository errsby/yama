import { useEffect, useRef } from 'react';

/**
 * Swipe from the left edge to go back, on touch screens where nothing else does it: the iOS home-screen app
 * (standalone PWA) and the native shell (Capacitor, "YamaApp" in the user agent). In Safari's own tab the
 * browser already has an edge swipe (it fires popstate, which the app handles), so this stays off there, and
 * on Android, whose system back gesture does the same.
 *
 * The page follows the finger (a transform only: no layout), and on release either springs back or slides out
 * to the right; then `onBack` runs and the page that comes in slides in from the left. Listeners are passive
 * (the gesture never blocks scrolling): a touch that starts as a vertical scroll is left alone.
 */
export function edgeSwipeBackSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!window.matchMedia?.('(pointer: coarse)').matches) return false;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (!ios) return false;
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches;
  return standalone || /YamaApp/.test(ua);
}

/** How far in from the left edge the swipe must start (Safari's own zone is about the same). */
const EDGE = 24;
/** Past this share of the width, or flicked fast enough, the release goes back. */
const COMMIT = 0.33;
const FLICK = 0.45; // px per ms
const EASE = 'cubic-bezier(0.16, 1, 0.3, 1)';

/** What a swipe that starts on this element goes back from; null: nothing to go back to there. */
export interface EdgeSwipeBackTarget {
  /** The element that moves with the finger. */
  moving: HTMLElement;
  /** Goes back one page. */
  onBack: () => void;
  /**
   * After going back, slide the new page in from the left on `moving` (the main page: the same element gets the
   * new content). Leave it off where the new page animates in by itself (the Index pages: ix-slide-back).
   */
  slideIn?: boolean;
}

/** One set of passive listeners on the document; `resolve` says, at touch start, what the swipe would go back from. */
export function useEdgeSwipeBack(resolve: (start: Element) => EdgeSwipeBackTarget | null, enabled = true) {
  // The latest resolver, so the listeners are attached once
  const resolveRef = useRef(resolve);
  resolveRef.current = resolve;

  useEffect(() => {
    if (!enabled || !edgeSwipeBackSupported()) return;
    const root = document;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let current: EdgeSwipeBackTarget | null = null;

    let startX = 0;
    let startY = 0;
    let startT = 0;
    let lastX = 0;
    let lastT = 0;
    let speed = 0;
    let el: HTMLElement | null = null;
    /** null: undecided; true: our swipe; false: a scroll (ignored until the touch ends) */
    let mine: boolean | null = null;
    let frame = 0;
    let dx = 0;
    let width = 1;

    const paint = () => {
      frame = 0;
      if (!el) return;
      const p = Math.min(1, dx / width);
      el.style.transform = `translate3d(${dx}px,0,0)`;
      el.style.boxShadow = `-12px 0 28px rgba(0,0,0,${(0.45 * (1 - p)).toFixed(3)})`;
    };

    const reset = (node: HTMLElement) => {
      node.style.transition = '';
      node.style.transform = '';
      node.style.boxShadow = '';
      node.style.willChange = '';
    };

    const onStart = (e: TouchEvent) => {
      mine = false;
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      if (!t || t.clientX > EDGE || !(e.target instanceof Element)) return;
      current = resolveRef.current(e.target);
      if (!current) return;
      el = current.moving;
      startX = lastX = t.clientX;
      startY = t.clientY;
      startT = lastT = e.timeStamp;
      speed = 0;
      dx = 0;
      mine = null;
    };

    const onMove = (e: TouchEvent) => {
      if (mine === false || !el) return;
      const t = e.touches[0];
      if (!t) return;
      const mx = t.clientX - startX;
      const my = t.clientY - startY;
      if (mine === null) {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        // Clearly sideways and to the right, or it is a scroll
        if (mx <= 0 || Math.abs(mx) < Math.abs(my) * 1.4) {
          mine = false;
          return;
        }
        mine = true;
        width = el.getBoundingClientRect().width || window.innerWidth || 1;
        el.style.transition = 'none';
        el.style.willChange = 'transform';
      }
      const dt = e.timeStamp - lastT;
      if (dt > 0) speed = 0.7 * ((t.clientX - lastX) / dt) + 0.3 * speed;
      lastX = t.clientX;
      lastT = e.timeStamp;
      dx = Math.max(0, mx);
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const onEnd = () => {
      const node = el;
      const was = mine;
      el = null;
      mine = false;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (!node || !was) return;
      const go = dx > width * COMMIT || (speed > FLICK && dx > 30 && lastT - startT < 400);
      if (!go) {
        node.style.transition = `transform 0.32s ${EASE}, box-shadow 0.32s ${EASE}`;
        node.style.transform = 'translate3d(0,0,0)';
        node.style.boxShadow = '';
        node.addEventListener('transitionend', () => reset(node), { once: true });
        window.setTimeout(() => reset(node), 400);
        return;
      }
      // Out to the right at about the finger's speed, then back
      const left = width - dx;
      const ms = reduced ? 0 : Math.round(Math.min(260, Math.max(120, left / Math.max(speed, 1.2))));
      node.style.transition = `transform ${ms}ms cubic-bezier(0.2, 0.7, 0.3, 1)`;
      node.style.transform = `translate3d(${width}px,0,0)`;
      node.style.boxShadow = '';
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        const back = current;
        current = null;
        const slide = !!back?.slideIn && !reduced;
        if (slide) {
          // The new page starts a little to the left and settles (the previous page "under" the one that left)
          node.style.transition = 'none';
          node.style.transform = `translate3d(${-Math.round(width * 0.28)}px,0,0)`;
          node.style.opacity = '0.6';
        } else {
          reset(node);
        }
        back?.onBack();
        if (!slide) return;
        // Two frames: the new content is drawn at the start spot before it moves
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            node.style.transition = `transform 0.38s ${EASE}, opacity 0.3s ease-out`;
            node.style.transform = 'translate3d(0,0,0)';
            node.style.opacity = '';
            window.setTimeout(() => reset(node), 420);
          })
        );
      };
      if (ms === 0) finish();
      else {
        node.addEventListener('transitionend', finish, { once: true });
        window.setTimeout(finish, ms + 60);
      }
    };

    root.addEventListener('touchstart', onStart, { passive: true });
    root.addEventListener('touchmove', onMove, { passive: true });
    root.addEventListener('touchend', onEnd, { passive: true });
    root.addEventListener('touchcancel', onEnd, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      root.removeEventListener('touchstart', onStart);
      root.removeEventListener('touchmove', onMove);
      root.removeEventListener('touchend', onEnd);
      root.removeEventListener('touchcancel', onEnd);
    };
  }, [enabled]);
}
