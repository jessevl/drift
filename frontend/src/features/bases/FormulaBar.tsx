/**
 * @file FormulaBar.tsx
 * @description The formula bar of a grid: the selected cell's reference with a caret, a hairline, the `fx` mark and the cell's content across the width: for a formula cell its expression (with field names) and its value, which is this device's own value while the row's edit is on its way. Hidden until a formula cell is selected or the bar is switched on in the toolbar's menu; `null` for the reference shows the empty state.
 * Used by: the base toolbar; its content for a cell comes from formulaBarContent.tsx.
 */
import type { ReactNode } from 'react';

export function FormulaBar({ reference, children }: { reference: ReactNode; children: ReactNode }) {
  const empty = reference === null;
  return (
    <div className="flex h-10 items-stretch text-[13px]" data-testid="formula-bar" data-empty={empty}>
      <div className="flex w-28 flex-shrink-0 sm:w-44 items-center justify-between gap-2 border-r border-[var(--line)] pl-3 pr-2 sm:pl-4 sm:pr-3">
        <span className={`min-w-0 truncate ${empty ? 'text-[var(--ink-2)]' : 'text-[var(--ink)]'}`}>{empty ? 'No selection' : reference}</span>
        <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true" className="flex-shrink-0 fill-[var(--ink-2)]">
          <path d="M0 0h8L4 5z" />
        </svg>
      </div>
      <span aria-hidden="true" className="flex w-8 flex-shrink-0 items-center justify-center font-serif sm:w-10 text-[13px] italic text-[var(--ink-2)]">
        fx
      </span>
      <div className={`flex min-w-0 flex-1 items-center truncate pr-4 ${empty ? 'italic text-[var(--ink-2)]' : 'text-[var(--ink)]'}`} title={typeof children === 'string' ? children : undefined}>
        {empty ? 'Select a cell to see its content' : children}
      </div>
    </div>
  );
}
