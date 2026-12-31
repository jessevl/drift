/**
 * @file useOffsetTop.ts
 * @description The distance from the top of the scroll area to an element, kept current: the index body or the head above a list can change height.
 * Used by: ChildrenView.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';

/** `watch` are the elements above `ref` whose height moves it. */
export function useOffsetTop(ref: RefObject<HTMLElement | null>, watch: RefObject<HTMLElement | null>[]): number {
  const [offset, setOffset] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setOffset(el.offsetTop);
    measure();
    const observer = new ResizeObserver(measure);
    for (const each of watch) if (each.current) observer.observe(each.current);
    return () => observer.disconnect();
    // The refs are stable; a new `watch` array every render must not re-measure (a forced layout) on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, ...watch]);
  return offset;
}
