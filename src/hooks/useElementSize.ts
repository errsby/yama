import { useCallback, useEffect, useRef, useState } from 'react';
import type { Size } from '../services/drawerLayout';

const same = (a: Size, b: Size): boolean => a.w === b.w && a.h === b.h;

/** Live size of an element: attach the returned ref. Unmounting keeps the last known size. */
export function useElementSize(initial: Size): [(el: HTMLElement | null) => void, Size] {
  const [size, setSize] = useState<Size>(initial);
  const observerRef = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    observerRef.current?.disconnect();
    observerRef.current = null;
    if (!el) return;
    const measure = () => {
      const next = { w: el.offsetWidth, h: el.offsetHeight };
      if (next.w > 0) setSize((prev) => (same(prev, next) ? prev : next));
    };
    measure();
    observerRef.current = new ResizeObserver(measure);
    observerRef.current.observe(el);
  }, []);
  return [ref, size];
}

export function useWindowSize(): Size {
  const [size, setSize] = useState<Size>(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    const update = () => {
      const next = { w: window.innerWidth, h: window.innerHeight };
      setSize((prev) => (same(prev, next) ? prev : next));
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return size;
}
