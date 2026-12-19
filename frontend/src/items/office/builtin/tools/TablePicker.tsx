/**
 * @file TablePicker.tsx
 * @description The table size picker: a grid of 9 by 7 cells that fills from the top left as the pointer (or the arrow keys) moves, "4 × 3 table" under it, and "Rows and columns…" for a larger table typed in.
 * Used by: the Word tool row (Table, Insert › Table).
 */
import { useState } from 'react';
import { FieldLabel, MenuField, MenuRule, PopoverButtons } from './menu';
import { FOCUS_RING, ROW } from './menuKit';
import { LineIcon } from '@frameer/icons/LineIcon';

const COLS = 9;
const ROWS = 7;

export function TablePicker({ onPick }: { onPick: (rows: number, columns: number) => void }) {
  const [at, setAt] = useState<{ rows: number; cols: number }>({ rows: 0, cols: 0 });
  const [typing, setTyping] = useState(false);
  const [rows, setRows] = useState('4');
  const [cols, setCols] = useState('3');
  if (typing) {
    const r = Number(rows);
    const c = Number(cols);
    const valid = Number.isInteger(r) && Number.isInteger(c) && r >= 1 && c >= 1 && r <= 500 && c <= 63;
    return (
      <div className="flex flex-col gap-2.5 p-1.5">
        <div className="flex gap-2">
          <div className="flex flex-1 flex-col gap-1.5">
            <FieldLabel>Columns</FieldLabel>
            <MenuField label="Columns" value={cols} onChange={setCols} autoFocus onEnter={() => valid && onPick(r, c)} />
          </div>
          <div className="flex flex-1 flex-col gap-1.5">
            <FieldLabel>Rows</FieldLabel>
            <MenuField label="Rows" value={rows} onChange={setRows} onEnter={() => valid && onPick(r, c)} />
          </div>
        </div>
        <PopoverButtons cancel={() => setTyping(false)} ok={() => onPick(r, c)} okLabel="Insert" okDisabled={!valid} />
      </div>
    );
  }
  return (
    <div className="flex flex-col">
      <div role="grid" aria-label="Table size" data-menu-grid="" data-cols={COLS} className="grid gap-1 px-2 pb-1 pt-2" style={{ gridTemplateColumns: `repeat(${COLS}, 18px)` }} onMouseLeave={() => setAt({ rows: 0, cols: 0 })}>
        {Array.from({ length: ROWS * COLS }, (_, i) => {
          const r = Math.floor(i / COLS) + 1;
          const c = (i % COLS) + 1;
          const lit = r <= at.rows && c <= at.cols;
          return (
            <button
              key={i}
              type="button"
              data-menu-item=""
              aria-label={`${c} × ${r} table`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setAt({ rows: r, cols: c })}
              onFocus={() => setAt({ rows: r, cols: c })}
              onClick={() => onPick(r, c)}
              className={`h-[18px] w-[18px] rounded-[4px] ${FOCUS_RING} ${lit ? 'bg-[var(--coral-soft)] shadow-[inset_0_0_0_1.5px_var(--coral)]' : 'shadow-[inset_0_0_0_1px_var(--line-2)]'}`}
            />
          );
        })}
      </div>
      <p aria-live="polite" className="pb-1.5 pt-1 text-center text-[12.5px] tabular-nums text-[var(--ink-2)]">
        {at.rows > 0 ? `${at.cols} × ${at.rows} table` : 'Choose a size'}
      </p>
      <MenuRule />
      <button type="button" data-menu-item="" onClick={() => setTyping(true)} className={`${ROW} text-[var(--ink)]`}>
        <LineIcon name="table" size={18} inherit className="text-[var(--ink-2)]" />
        <span className="flex-1">Rows and columns…</span>
      </button>
    </div>
  );
}
