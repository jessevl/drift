/**
 * @file SmartResultGrid.tsx
 * @description The matches of a smart folder as tiles (the Grid view): each item is its glyph and name. A "Show more" button loads the next page.
 * Used by: the saved view.
 */
import type { SmartRow } from '@/api/smartApi';
import { useItemCommands } from '@/items/actions/useItemCommands';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemName } from '@/items/ui/ItemName';
import { useItemsStore } from '@/stores/itemsStore';

const TILE = 'flex min-h-[96px] flex-col justify-between gap-2 rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] p-3';

function Tile({ row }: { row: SmartRow }) {
  const commands = useItemCommands();
  const item = useItemsStore((s) => s.byId[row.item.id]) ?? row.item;
  return (
    <li className={TILE}>
      <ItemGlyph item={item} size="lg" />
      <button type="button" onClick={() => commands.open(item)} className="truncate rounded text-left text-sm font-medium text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        <ItemName name={item.name} type={item.type} />
      </button>
    </li>
  );
}

export function SmartResultGrid({ rows, hasMore, loading, onLoadMore, label }: { rows: readonly SmartRow[]; hasMore: boolean; loading: boolean; onLoadMore: () => void; label: string }) {
  return (
    <div className="flex flex-col gap-3 overflow-auto">
      <ul aria-label={label} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {rows.map((row) => (
          <Tile key={`i:${row.item.id}`} row={row} />
        ))}
      </ul>
      {rows.length === 0 ? <p className="py-10 text-center text-sm text-[var(--ink-2)]">{loading ? 'Looking…' : 'Nothing matches right now.'}</p> : null}
      {hasMore ? (
        <button type="button" disabled={loading} onClick={onLoadMore} className="self-center rounded-[10px] border border-[var(--line-2)] px-4 py-2 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          Show more
        </button>
      ) : null}
    </div>
  );
}
