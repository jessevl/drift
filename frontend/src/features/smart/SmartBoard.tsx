/**
 * @file SmartBoard.tsx
 * @description The Board view of a smart folder: one column per group (kind, folder or day), the matches as cards that open the item.
 * Used by: the saved view.
 */
import { useMemo } from 'react';
import type { SmartRow } from '@/api/smartApi';
import { useItemCommands } from '@/items/actions/useItemCommands';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemName } from '@/items/ui/ItemName';
import { useItemsStore } from '@/stores/itemsStore';
import type { SmartGroupBy } from '@/items/smartDoc';
import { boardColumns } from './boardCalendar';

function Card({ row }: { row: SmartRow }) {
  const commands = useItemCommands();
  return (
    <li data-testid="smart-card" className="flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper)] p-2.5">
      <ItemGlyph item={row.item} size="sm" />
      <button type="button" onClick={() => commands.open(row.item)} className="min-w-0 flex-1 truncate rounded text-left text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        <ItemName name={row.item.name} type={row.item.type} />
      </button>
    </li>
  );
}

interface Props {
  rows: readonly SmartRow[];
  groupBy: SmartGroupBy;
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
  label: string;
}

export function SmartBoard({ rows, groupBy, hasMore, loading, onLoadMore, label }: Props) {
  const byId = useItemsStore((s) => s.byId);
  const columns = useMemo(() => boardColumns(rows, groupBy, { byId }), [rows, groupBy, byId]);

  return (
    <div className="flex flex-col gap-3">
      <div role="list" aria-label={label} className="flex items-start gap-3 overflow-x-auto pb-2">
        {columns.map((column) => (
          <section
            key={column.key}
            role="listitem"
            aria-label={column.label}
            data-testid="smart-column"
            className="flex w-[260px] flex-none flex-col gap-2 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper-2)] p-2.5"
          >
            <h3 className="flex items-center justify-between px-1 text-xs font-semibold text-[var(--ink-2)]">
              <span>{column.label}</span>
              <span className="tabular-nums">{column.rows.length}</span>
            </h3>
            <ul className="flex flex-col gap-2">
              {column.rows.map((row) => (
                <Card key={`i:${row.item.id}`} row={row} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {columns.every((c) => c.rows.length === 0) ? <p className="py-10 text-center text-sm text-[var(--ink-2)]">{loading ? 'Looking…' : 'Nothing matches right now.'}</p> : null}
      {hasMore ? (
        <button type="button" disabled={loading} onClick={onLoadMore} className="self-center rounded-[10px] border border-[var(--line-2)] px-4 py-2 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          Show more
        </button>
      ) : null}
    </div>
  );
}
