import { useLayoutEffect, useRef } from 'react';

/**
 * Slides an element to its new spot with a damped spring whenever `trigger` changes (FLIP): it is
 * measured before and after the layout change, then animated from the old spot. The spring overshoots
 * a little and settles, and the element stretches slightly along the way while it moves fast, so it
 * reads as something with weight being let go rather than a slide on a curve.
 */
export function useSpringSlide<T extends HTMLElement>(trigger: unknown, opts: { stiffness?: number; damping?: number } = {}) {
  const ref = useRef<T>(null);
  const last = useRef<{ trigger: unknown; left: number } | null>(null);
  const running = useRef<Animation | null>(null);
  const { stiffness = 170, damping = 21 } = opts;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const prev = last.current;
    const moving = running.current?.playState === 'running';
    if (prev && Object.is(prev.trigger, trigger)) {
      // An ordinary re-render: leave a spring in flight alone, and only note the resting spot when still
      if (!moving) last.current = { trigger, left: el.getBoundingClientRect().left };
      return;
    }
    // The layout switched: measure the new resting spot without the old spring's offset, then spring there
    running.current?.cancel();
    running.current = null;
    const left = el.getBoundingClientRect().left;
    last.current = { trigger, left };
    if (!prev) return;
    const dx = prev.left - left;
    if (Math.abs(dx) < 2) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    if (typeof el.animate !== 'function') return;
    running.current = el.animate(springKeyframes(dx, stiffness, damping), {
      duration: springDuration(stiffness, damping),
      easing: 'linear',
    });
  });

  return ref;
}

/** Samples a damped spring from `dx` to 0 (unit mass), adding a stretch that follows the speed. */
function springKeyframes(dx: number, stiffness: number, damping: number): Keyframe[] {
  const frames: Keyframe[] = [];
  const total = springDuration(stiffness, damping) / 1000;
  const steps = 48;
  const dt = total / steps;
  let x = dx;
  let v = 0;
  const maxSpeed = Math.abs(dx) * Math.sqrt(stiffness) * 0.6 || 1;
  for (let i = 0; i <= steps; i++) {
    const speed = Math.min(1, Math.abs(v) / maxSpeed);
    const stretch = 1 + speed * 0.06;
    const lean = Math.sign(v) * speed * -3;
    frames.push({ transform: `translateX(${x.toFixed(2)}px) scaleX(${stretch.toFixed(3)}) skewX(${lean.toFixed(2)}deg)`, offset: i / steps });
    // Semi-implicit Euler in small substeps for a stable curve
    for (let s = 0; s < 4; s++) {
      const h = dt / 4;
      v += (-stiffness * x - damping * v) * h;
      x += v * h;
    }
  }
  frames[frames.length - 1] = { transform: 'none', offset: 1 };
  return frames;
}

/** Long enough for the spring to settle within a pixel. */
function springDuration(stiffness: number, damping: number): number {
  const zeta = damping / (2 * Math.sqrt(stiffness));
  const settle = 4 / (zeta * Math.sqrt(stiffness));
  return Math.round(Math.min(900, Math.max(380, settle * 1000)));
}
