/**
 * @file useWidthBand.ts
 * @description Which band of widths an element is in (the page's rail, slim ticks or neither), without reading the layout while React commits: a ResizeObserver reports the width after the browser's own layout, and a change of band is drawn at once, before the paint. Reading the width in a layout effect forced a second style and layout of the whole new page inside the click that opened it.
 * Used by: PageBody.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/** `band` must be stable (a module-level function); `initial` is the band drawn before the first report (where nothing has a size, as in tests, it stays). */
export function useWidthBand<T extends string>(ref: RefObject<HTMLElement | null>, band: (width: number) => T, initial: T): T {
  const [value, setValue] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width <= 0) return;
      const next = band(width);
      // Before the paint: the browser lays out again after the observer, so the page never shows in the wrong band.
      flushSync(() => setValue(next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, band]);
  return value;
}
