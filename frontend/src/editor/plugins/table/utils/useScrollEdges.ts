/**
 * @file useScrollEdges.ts
 * @description The soft edge cue of a sideways-scrolling box: a wide table fades out at the side that has more to show (and at the left once it is scrolled), the faded-edge pattern the lists use, instead of being cut off with nothing saying it goes on. It also says whether the box scrolls at all, for the drawn scroll bar under the table.
 * Used by: table/elements/Table.
 */
import { useCallback, useEffect, useState, type CSSProperties, type UIEvent } from 'react';

/** How far the fade reaches into the box. */
const FADE_PX = 48;

interface Edges {
  start: boolean;
  end: boolean;
}

interface ScrollEdges {
  setBox: (box: HTMLDivElement | null) => void;
  /** The box once mounted, while it has more to show than fits. */
  scrolling: HTMLDivElement | null;
  style: CSSProperties | undefined;
  onScroll: (event: UIEvent<HTMLDivElement>) => void;
}

/** The callback ref and scroll handler for the scrolling box, and the style that fades the sides with content beyond them. */
export function useScrollEdges(): ScrollEdges {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState<Edges>({ start: false, end: false });
  const measure = useCallback((el: HTMLDivElement) => {
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((now) => (now.start === start && now.end === end ? now : { start, end }));
  }, []);
  useEffect(() => {
    if (!box) return undefined;
    // The box changes size with the window and the side panel, and its table with every column edit.
    const observer = new ResizeObserver(() => measure(box));
    observer.observe(box);
    for (const child of Array.from(box.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [box, measure]);
  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => measure(event.currentTarget), [measure]);
  if (!edges.start && !edges.end) return { setBox, scrolling: null, style: undefined, onScroll };
  const mask = `linear-gradient(to right, ${edges.start ? `transparent 0, #000 ${FADE_PX}px` : '#000 0'}, ${edges.end ? `#000 calc(100% - ${FADE_PX}px), transparent 100%` : '#000 100%'})`;
  return { setBox, scrolling: box, style: { maskImage: mask, WebkitMaskImage: mask }, onScroll };
}
