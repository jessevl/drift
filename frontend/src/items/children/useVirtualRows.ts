/**
 * @file useVirtualRows.ts
 * @description Virtualization of the table, list, grid and cards modes: only the rows (or lines of tiles) in view, plus a few more, are rendered, so a folder of 10,000 rows costs the same as one of 20. Wraps `@tanstack/react-virtual` with fixed row heights.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageCollection.tsx
 *
 * Also asks for the next page of a listing when the last rows come into view.
 * Used by: TableMode, ListMode, TileMode.
 */
import { useEffect, useImperativeHandle, type RefObject } from 'react';
import { useVirtualizer, type VirtualItem } from '@tanstack/react-virtual';

/** What a mode tells the view about its geometry, for keyboard movement. */
export interface ScrollApi {
  /** Scrolls so the item at this index is visible. */
  scrollTo: (index: number) => void;
  /** Items per row: 1 for the table and list. */
  columns: number;
}

interface Options {
  /** Rows (or lines of tiles). */
  count: number;
  /** Height of one row, gap included; a function when rows differ (group headings among lines of tiles). */
  size: number | ((line: number) => number);
  scrollRef: RefObject<HTMLElement | null>;
  /** Items per row, for mapping an item index to its row. */
  columns: number;
  api: RefObject<ScrollApi | null>;
  /** The row an item index sits on, when it is not simply `index / columns` (grouped tiles). */
  lineOf?: (index: number) => number;
  /** Called when the last rows come into view. */
  onNearEnd?: () => void;
  /** Distance from the top of the scroll area to the first row (a page folder's index body above the list). */
  scrollMargin?: number;
}

/** How many rows beyond the edges are rendered. A line of tiles is several times taller than a row, so fewer lines are enough. */
const ROW_OVERSCAN = 6;
const TILE_OVERSCAN = 2;
/** How close to the end of the loaded rows (or lines of tiles) the next page is requested. */
const PREFETCH_ROWS = 40;
const PREFETCH_LINES = 8;

export function useVirtualRows({ count, size, scrollRef, columns, api, lineOf, onNearEnd, scrollMargin = 0 }: Options): { rows: VirtualItem[]; total: number } {
  // TanStack Virtual hands out functions that change identity with the scroll position; nothing here memoizes them.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: typeof size === 'function' ? size : () => size,
    overscan: columns > 1 ? TILE_OVERSCAN : ROW_OVERSCAN,
    scrollMargin,
  });

  // Row heights are cached by index; a new height (another mode, a resized window) starts over.
  useEffect(() => {
    virtualizer.measure();
  }, [size, virtualizer]);

  useImperativeHandle(api, () => ({ scrollTo: (index) => virtualizer.scrollToIndex(lineOf ? (lineOf(index) ?? 0) : Math.floor(index / columns), { align: 'auto' }), columns }), [virtualizer, columns, lineOf]);

  // Starts are relative to the list, whatever sits above it in the scroll area.
  const rows = virtualizer.getVirtualItems().map((row) => (scrollMargin === 0 ? row : { ...row, start: row.start - scrollMargin }));
  const lastIndex = rows[rows.length - 1]?.index ?? -1;
  useEffect(() => {
    // The next page is asked for well before the end (a screen or two of rows), so scrolling never waits for it.
    const ahead = columns > 1 ? PREFETCH_LINES : PREFETCH_ROWS;
    if (lastIndex >= 0 && lastIndex >= count - ahead - 1) onNearEnd?.();
  }, [lastIndex, count, columns, onNearEnd]);

  return { rows, total: virtualizer.getTotalSize() };
}
