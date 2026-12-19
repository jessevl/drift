/**
 * @file frozenEdge.ts
 * @description The edge of the frozen first column: a Frameer shadow that shows only while the grid is scrolled sideways, so the column reads as lifted over the cells that slide under it.
 * Used by: the grid (header, rows and footer of the first column).
 *
 * The shadow is clipped to the column's right edge, so it does not bleed onto the rows above and below.
 */
import { useCallback, useState, type UIEvent } from 'react';

/** Added to the sticky first-column cells while the grid is scrolled horizontally. */
export const FROZEN_EDGE = 'shadow-[var(--shadow-float)] [clip-path:inset(0_-10px_0_0)]';

/** Whether the grid is scrolled sideways, and the scroll handler that keeps it current. */
export function useScrolledX(): { scrolledX: boolean; onScroll: (event: UIEvent<HTMLElement>) => void } {
  const [scrolledX, setScrolledX] = useState(false);
  const onScroll = useCallback((event: UIEvent<HTMLElement>) => {
    const next = event.currentTarget.scrollLeft > 0;
    setScrolledX((current) => (current === next ? current : next));
  }, []);
  return { scrolledX, onScroll };
}
