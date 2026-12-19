/**
 * @file useElementWidth.ts
 * @description The width of an element, kept up to date with a ResizeObserver. Falls back to a desktop width where nothing has a size (tests).
 * Used by: the table and tile modes.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';

export function useElementWidth(ref: RefObject<HTMLElement | null>, fallback: number): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width || fallback;
}
