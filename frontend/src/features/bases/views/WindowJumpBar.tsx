/**
 * @file WindowJumpBar.tsx
 * @description The strip above the cards of a base that is read in windows (over 5,000 rows): which rows are loaded, a button for the rows before them and a "Go to row" box. The grid reaches any row by its scrollbar; cards have no scroll height for the whole view, so they jump by number instead of paging through every window before it.
 * Used by: the gallery view and the phone cards.
 */
import { useState } from 'react';

/** Where a window of a jump starts, one half page before the target (the store centers the window on the line it is given). */
const STEP_BACK = 100;

export interface WindowedCards {
  /** The line of the view that the first loaded row is. */
  start: number;
  /** The lines of the whole view. */
  total: number;
  /** Loads the window around a line. */
  onJump: (index: number) => void;
}

const BUTTON = 'h-8 rounded-md border border-[var(--line)] px-3 text-[13px] text-[var(--ink-2)] hover:bg-[var(--hover)] disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

export function WindowJumpBar({ windowed, loaded }: { windowed: WindowedCards; loaded: number }) {
  const { start, total, onJump } = windowed;
  const [target, setTarget] = useState('');
  if (total <= loaded && start === 0) return null;
  const go = () => {
    const line = Math.floor(Number(target));
    if (!Number.isFinite(line) || line < 1) return;
    onJump(Math.min(line, Math.max(total, 1)) - 1);
    setTarget('');
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-2)]" data-testid="window-jump">
      <span role="status">
        Rows {(start + 1).toLocaleString()} to {(start + loaded).toLocaleString()} of {total.toLocaleString()}
      </span>
      <button type="button" disabled={start === 0} onClick={() => onJump(Math.max(0, start - STEP_BACK))} className={BUTTON}>
        Earlier rows
      </button>
      <label className="flex items-center gap-1.5">
        <span>Go to row</span>
        <input
          type="number"
          min={1}
          max={Math.max(total, 1)}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') go();
          }}
          aria-label="Go to row number"
          className="h-8 w-24 rounded-md border border-[var(--line-2)] bg-[var(--paper)] px-2 text-[13px] text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
        />
      </label>
    </div>
  );
}
