/**
 * @file opensAtLeft.ts
 * @description A table that appears in the page (a paste, the slash menu, a page opening) shows its first columns. The caret a paste
 * leaves in the last cell would make the editor scroll the table's own scroller to that cell, so a wide table would come in scrolled
 * to its far right. This keeps it at the left, with the caret in the last cell. A later move of the caret into a
 * cell out of view still scrolls the table to it.
 * Used by: TableView.
 */
import { useCallback, useRef } from 'react';

/** A ref for the table's scroller: the first time it is on the page, it is put back at its left edge once the editor's scroll is done. */
export function useOpensAtLeft(): (scroller: HTMLElement | null) => void {
  const placed = useRef(false);
  return useCallback((scroller: HTMLElement | null) => {
    if (!scroller || placed.current) return;
    placed.current = true;
    // The editor scrolls the caret into view in the same commit that draws the table (its layout effect): back to the left after it.
    requestAnimationFrame(() => {
      scroller.scrollLeft = 0;
    });
  }, []);
}
