/**
 * @file SmartResultList.tsx
 * @description The matches of a smart folder as one list container: group headers (a folder dot, a count of nothing: just the label), item rows with their glyph, a quiet "why" line and a chip (the change date). Virtualized, and it asks for the next page near the end.
 *
 * Used by: the editor's preview, the saved view and the embed.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import type { SmartRow } from '@/api/smartApi';
import { useItemCommands } from '@/items/actions/useItemCommands';
import { ItemGlyph } from '@/items/ItemGlyph';
import { ItemName } from '@/items/ui/ItemName';
import { relativeTime } from '@/lib/format';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemsStore } from '@/stores/itemsStore';
import { groupRows, type ResultEntry } from './grouping';
import type { SmartGroupBy } from '@/items/smartDoc';

const HEAD_HEIGHT = 30;
const ROW_HEIGHT = 44;

interface Props {
  rows: readonly SmartRow[];
  groupBy: SmartGroupBy;
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
  /** What to say when nothing matches. */
  empty?: string;
  label: string;
  /** Sizing of the scroll container; it fills its parent by default. */
  className?: string;
}

function ItemRowView({ row }: { row: SmartRow }) {
  const commands = useItemCommands();
  const item = useItemsStore((s) => s.byId[row.item.id]) ?? row.item;
  return (
    <div
      className="flex h-full items-center gap-3 px-3.5"
      onContextMenu={(event) => {
        event.preventDefault();
        useItemMenuStore.getState().open('menu', [item], { x: event.clientX, y: event.clientY });
      }}
    >
      <ItemGlyph item={item} size="sm" />
      <button type="button" onClick={() => commands.open(item)} className="min-w-0 flex-1 truncate rounded text-left text-sm text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        <ItemName name={item.name} type={item.type} />
      </button>
      {row.why ? <span className="hidden flex-none text-xs text-[var(--ink-2)] sm:inline">{row.why}</span> : null}
      <span className="flex-none rounded-full bg-[var(--paper-3)] px-2 py-0.5 text-xs font-medium text-[var(--ink-2)]">{relativeTime(item.updated)}</span>
    </div>
  );
}

export function SmartResultList({ rows, groupBy, hasMore, loading, onLoadMore, empty = 'Nothing matches right now.', label, className = 'min-h-0 flex-1' }: Props) {
  const byId = useItemsStore((s) => s.byId);
  const entries = useMemo<ResultEntry[]>(() => groupRows(rows, groupBy, { byId }), [rows, groupBy, byId]);
  const scroller = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line react-hooks/incompatible-library -- the virtualizer is only read in this component
  const virtual = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => (entries[index]?.type === 'head' ? HEAD_HEIGHT : ROW_HEIGHT),
    overscan: 8,
  });
  const items = virtual.getVirtualItems();
  const lastIndex = items[items.length - 1]?.index ?? -1;

  useEffect(() => {
    if (hasMore && !loading && lastIndex >= entries.length - 6) onLoadMore();
  }, [hasMore, loading, lastIndex, entries.length, onLoadMore]);

  if (entries.length === 0) {
    return (
      <div className="rounded-[var(--radius-list)] border border-[var(--line)]">
        {loading ? (
          <p className="px-4 py-10 text-center text-sm text-[var(--ink-2)]">Looking…</p>
        ) : (
          <EmptyState kind="search" title="Nothing matches yet">
            {empty}
          </EmptyState>
        )}
      </div>
    );
  }

  return (
    <div ref={scroller} role="list" aria-label={label} className={`${className} overflow-auto rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]`}>
      <div className="relative w-full" style={{ height: virtual.getTotalSize() }}>
        {items.map((v) => {
          const entry = entries[v.index];
          if (!entry) return null;
          return (
            <div
              key={entry.key}
              role={entry.type === 'head' ? 'presentation' : 'listitem'}
              data-testid={entry.type === 'head' ? 'smart-group' : 'smart-row'}
              className={`absolute left-0 top-0 w-full border-b border-[var(--line)] ${entry.type === 'head' ? 'flex items-center bg-[var(--paper-2)] px-3.5 text-xs font-semibold text-[var(--ink-2)]' : ''}`}
              style={{ height: v.size, transform: `translateY(${v.start}px)` }}
            >
              {entry.type === 'head' ? entry.label : <ItemRowView row={entry.row} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
