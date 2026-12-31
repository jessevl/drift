/**
 * @file TableMode.tsx
 * @description The table mode: one hairline container with a header of uppercase kickers on `--paper-2` (click Name, Modified or Size to sort), then 52 px rows with a round checkbox on hover, the thumbnail (or glyph), the name, and the chosen columns (people, tags, modified with who changed it, size, type, created) and star, share and `…` actions that fade in on hover. Only the rows in view are rendered.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageTableView.tsx
 *
 * Used by: ChildrenView.
 */
import { memo, type RefObject } from 'react';
import { shownName } from '@/items/registry';
import { ArrowDown, ArrowUp } from '@/items/icons/lucide';
import { kindOf } from '@/items/filters';
import { kindLabel } from '@/items/glyphKinds';
import type { Item, SortField } from '@/items/types';
import type { ColumnId } from '@/items/viewSettings';
import { formatBytes, relativeTime } from '@/lib/format';
import { TagBadge } from '@/items/ui/TagBadge';
import { SmartCountChip } from '@/items/ui/SmartCountChip';
import { useChildren, type GridProps } from './ChildrenContext';
import { useSettingsStore } from '@/stores/settingsStore';
import { fittingColumns, rowHeights, tableTemplate } from './layout';
import { useElementWidth } from './useElementWidth';
import { EditableName, OfflineMark, SelectCheck, StarMark } from './parts';
import { ModifiedText, PeopleCell, RowActions, RowThumb } from './rowParts';
import { EditingMark } from '../office/EditingMark';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { nameHint } from './metaLine';
import { STAGE_STICKY } from '@/lib/stageScroll';
import { PhoneRow } from './PhoneRow';
import { useItemInteractions } from './useItemInteractions';
import { useVirtualRows, type ScrollApi } from './useVirtualRows';

const COLUMN_LABELS: Record<ColumnId, string> = { people: 'People', tags: 'Tags', modified: 'Modified', size: 'Size', type: 'Type', created: 'Created' };
/** The columns the server can sort by. */
const SORT_OF: Partial<Record<ColumnId | 'name', SortField>> = { name: 'name', modified: 'updated', created: 'created', type: 'kind', size: 'size' };

function Cell({ column, item, now }: { column: ColumnId; item: Item; now: number }) {
  switch (column) {
    case 'people':
      return (
        <div role="gridcell" className="min-w-0">
          <PeopleCell item={item} />
        </div>
      );
    case 'modified':
      return (
        <div role="gridcell" className="flex min-w-0 items-center text-[12.5px] text-[var(--ink-2)]">
          <ModifiedText item={item} now={now} />
        </div>
      );
    case 'size':
      return (
        <div role="gridcell" data-testid="item-size" className="text-[12.5px] tabular-nums text-[var(--ink-2)]">
          {item.size > 0 ? formatBytes(item.size) : '—'}
        </div>
      );
    case 'type':
      return (
        <div role="gridcell" className="truncate text-[12.5px] text-[var(--ink-2)]">
          {kindLabel(kindOf(item))}
        </div>
      );
    case 'created':
      return (
        <div role="gridcell" data-testid="item-time" className="truncate text-[12.5px] text-[var(--ink-2)]">
          {relativeTime(item.created, now)}
        </div>
      );
    case 'tags': {
      const tags = item.tags ?? [];
      return (
        <div role="gridcell" className="flex min-w-0 items-center gap-1 overflow-hidden">
          {tags.slice(0, 2).map((tag) => (
            <TagBadge key={tag} tag={tag} />
          ))}
          {tags.length > 2 ? <span className="text-xs text-[var(--ink-2)]">+{tags.length - 2}</span> : null}
        </div>
      );
    }
  }
}

const TableRow = memo(function TableRow({ item, top, template, columns }: { item: Item; top: number; template: string; columns: readonly ColumnId[] }) {
  const height = rowHeights(useSettingsStore((s) => s.density)).table;
  const { props, selected, dropHovered, ctx } = useItemInteractions(item);
  return (
    <div
      role="row"
      {...props}
      style={{ height, transform: `translateY(${top}px)`, gridTemplateColumns: template }}
      className={`group/item absolute left-0 top-0 grid w-full items-center gap-3 border-b border-[var(--line)] px-3 text-sm text-[var(--ink)] group-focus-visible/grid:data-[active=true]:shadow-[inset_0_0_0_2px_var(--coral-line)] ${
        dropHovered ? 'bg-[var(--coral-soft)] shadow-[inset_0_0_0_2px_var(--coral)]' : selected ? 'bg-[var(--coral-soft)]' : 'hover:bg-[var(--hover)]'
      }`}
    >
      <div role="gridcell" className="flex min-w-0 items-center gap-3">
        <SelectCheck name={shownName(item.name, item.type, ctx.names)} selected={selected} onToggle={() => ctx.toggle(item)} />
        <RowThumb item={item} />
        <EditableName item={item} context={ctx.names} className="font-medium" />
        {nameHint(item) ? <span data-testid="name-hint" className="flex-shrink-0 text-[12px] text-[var(--ink-2)] max-md:hidden">{nameHint(item)}</span> : null}
        <StarMark starred={ctx.starred.has(item.id)} />
        <OfflineMark item={item} />
        {item.type === 'smart' ? <SmartCountChip id={item.id} /> : null}
        <EditingMark itemId={item.id} />
      </div>
      {columns.map((column) => (
        <Cell key={column} column={column} item={item} now={ctx.now} />
      ))}
      <RowActions item={item} context={ctx.names} starred={ctx.starred.has(item.id)} onStar={() => ctx.toggleStar(item)} onShare={() => ctx.share(item)} onMenu={(anchor) => ctx.openMenu(item, anchor)} />
    </div>
  );
});

interface TableModeProps {
  items: readonly Item[];
  scrollRef: RefObject<HTMLElement | null>;
  api: RefObject<ScrollApi | null>;
  gridProps: GridProps;
  onSort: (field: SortField) => void;
  onNearEnd: () => void;
  scrollMargin: number;
  /** Rows straight on the page from edge to edge (the drive on a phone) instead of in a bordered card. */
  bleed?: boolean;
}

export function TableMode({ items, scrollRef, api, gridProps, onSort, onNearEnd, scrollMargin, bleed = false }: TableModeProps) {
  const { view } = useChildren();
  const width = useElementWidth(scrollRef, 1200);
  const columns = fittingColumns(view.columns, width);
  const template = tableTemplate(columns);
  const phone = useIsMobile();
  const heights = rowHeights(useSettingsStore((s) => s.density));
  const { rows, total } = useVirtualRows({ count: items.length, size: phone ? heights.phone : heights.table, scrollRef, columns: 1, api, onNearEnd, scrollMargin });

  const heading = (id: ColumnId | 'name', label: string, className = '') => {
    const field = SORT_OF[id];
    const active = field !== undefined && view.sort.by === field;
    const sorted = active ? (view.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
    return (
      <div key={id} role="columnheader" aria-sort={field ? sorted : undefined} className={`min-w-0 ${className}`}>
        {field ? (
          <button
            type="button"
            onClick={() => onSort(field)}
            className={`flex items-center gap-1 rounded px-1 text-[11px] font-semibold uppercase tracking-[0.08em] outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)]'}`}
          >
            {label}
            {active ? view.sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : <ArrowDown className="h-3 w-3" aria-hidden="true" /> : null}
          </button>
        ) : (
          <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">{label}</span>
        )}
      </div>
    );
  };

  return (
    <div {...gridProps} className={`group/grid overflow-clip bg-[var(--paper)] outline-none ${bleed ? '-mx-3.5' : 'rounded-[var(--radius-list)] border border-[var(--line)]'}`}>
      {phone ? null : (
        <div role="row" style={{ gridTemplateColumns: template }} className={`float-bar ${STAGE_STICKY} z-10 grid h-10 items-center gap-3 px-3`}>
          {heading('name', 'Name', 'pl-[68px]')}
          {columns.map((column) => heading(column, COLUMN_LABELS[column]))}
          <span role="columnheader" className="sr-only">
            Actions
          </span>
        </div>
      )}
      <div role="rowgroup" style={{ height: total }} className="relative">
        {rows.map((row) => {
          const item = items[row.index];
          if (!item) return null;
          return phone ? <PhoneRow key={item.id} item={item} top={row.start} /> : <TableRow key={item.id} item={item} top={row.start} template={template} columns={columns} />;
        })}
      </div>
    </div>
  );
}
