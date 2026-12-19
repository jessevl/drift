/**
 * @file OpenPill.tsx
 * @description The "Open" pill on the selected row's first cell: it opens the record in the side panel. The word is drawn by CSS (the button's name is "Open record"), so it does not become part of the cell's text, which copying, tests and screen readers read.
 * Used by: the grid.
 */
import { Maximize2 } from '@/items/icons/lucide';

export function OpenPill({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      data-testid="open-row-pill"
      aria-label="Open record"
      // The cell under the pill handles pointer presses; the pill must not start a selection drag.
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      className="after:content-['Open'] absolute right-1.5 top-1/2 z-[6] flex h-6 -translate-y-1/2 items-center gap-1 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-2 text-xs font-medium text-[var(--ink)] shadow-[var(--shadow-pill)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
    >
      <Maximize2 className="h-3 w-3" aria-hidden="true" />
    </button>
  );
}
