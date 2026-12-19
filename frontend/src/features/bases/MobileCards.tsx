/**
 * @file MobileCards.tsx
 * @description The phone layout of a grid view: each row as a card with its primary field and two more fields; a tap opens the row's details.
 * Used by: the base view on narrow screens.
 */
import { keptText, shownValue } from './shownValue';
import { cellText } from '@/items/bases/format';
import type { BaseDoc, BaseRow, FieldDef, ViewDef } from '@/items/bases/types';
import { useRowColors } from './colors';
import { CellView } from './grid/Cell';
import { WindowJumpBar, type WindowedCards } from './views/WindowJumpBar';

export function MobileCards({ doc, view, fields, rows, onOpen, hasMore, onLoadMore, windowed }: { doc: BaseDoc; view: ViewDef; fields: FieldDef[]; rows: BaseRow[]; onOpen: (rowId: string) => void; hasMore: boolean; onLoadMore: () => void; windowed?: WindowedCards }) {
  const primary = doc.fields[doc.primaryField];
  const colors = useRowColors(doc, view);
  const extra = fields.filter((f) => f.id !== doc.primaryField).slice(0, 2);
  return (
    <ul aria-label="Rows" data-testid="base-cards" className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pb-24">
      {windowed ? (
        <li>
          <WindowJumpBar windowed={windowed} loaded={rows.length} />
        </li>
      ) : null}
      {rows.map((row) => (
        <li key={row.id}>
          <button type="button" onClick={() => onOpen(row.id)} style={colors.row(row)} className="flex w-full flex-col gap-1 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-3 text-left">
            <span className="text-sm font-medium text-[var(--ink)]">{primary ? cellText(primary, shownValue(doc, row, primary)) || 'Untitled' : 'Row'}</span>
            {extra.map((f) => (
              <span key={f.id} className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
                <span className="w-20 flex-shrink-0 truncate">{f.name}</span>
                <span className="min-w-0 flex-1 text-[var(--ink)]">
                  <CellView field={f} value={shownValue(doc, row, f)} kept={keptText(row, f)} />
                </span>
              </span>
            ))}
          </button>
        </li>
      ))}
      {hasMore ? (
        <li>
          <button type="button" onClick={onLoadMore} className="h-9 w-full rounded-md border border-[var(--line)] text-[13px] text-[var(--ink-2)]">
            Load more
          </button>
        </li>
      ) : null}
    </ul>
  );
}
