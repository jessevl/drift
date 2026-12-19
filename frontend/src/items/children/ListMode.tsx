/**
 * @file ListMode.tsx
 * @description The list mode: compact rows with the glyph, the name, a line of excerpt, the tags and the modified date. The default for page folders, where it reads as a page with subpages. Only the rows in view are rendered.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageRow.tsx
 *
 * Used by: ChildrenView.
 */
import { memo, useMemo, type RefObject } from 'react';
import { shownName } from '@/items/registry';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import { TagBadge } from '@/items/ui/TagBadge';
import { relativeTime } from '@/lib/format';
import { SmartCountChip } from '@/items/ui/SmartCountChip';
import type { GridProps } from './ChildrenContext';
import { useSettingsStore } from '@/stores/settingsStore';
import { rowHeights } from './layout';
import { EditableName, OfflineMark, RowMenuButton, SelectCheck, StarMark } from './parts';
import { EditingMark } from '../office/EditingMark';
import { useItemInteractions } from './useItemInteractions';
import { useVirtualRows, type ScrollApi } from './useVirtualRows';

const ListRow = memo(function ListRow({ item, top }: { item: Item; top: number }) {
  const height = rowHeights(useSettingsStore((s) => s.density)).list;
  const { props, selected, dropHovered, ctx } = useItemInteractions(item);
  const tags = item.tags ?? [];
  return (
    <div
      role="row"
      {...props}
      style={{ height, transform: `translateY(${top}px)` }}
      className={`group/item absolute left-0 top-0 flex w-full items-center gap-3 border-b border-[var(--line)] px-3 text-sm text-[var(--ink)] group-focus-visible/grid:data-[active=true]:shadow-[inset_0_0_0_2px_var(--coral-line)] ${
        dropHovered ? 'bg-[var(--coral-soft)] shadow-[inset_0_0_0_2px_var(--coral)]' : selected ? 'bg-[var(--coral-soft)]' : 'hover:bg-[var(--hover)]'
      }`}
    >
      <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-3">
        <SelectCheck name={shownName(item.name, item.type, ctx.names)} selected={selected} onToggle={() => ctx.toggle(item)} />
        <ItemGlyph item={item} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2 font-medium">
            <EditableName item={item} context={ctx.names} />
            <StarMark starred={ctx.starred.has(item.id)} />
            <OfflineMark item={item} />
            {item.type === 'smart' ? <SmartCountChip id={item.id} /> : null}
            <EditingMark itemId={item.id} />
          </span>
          {item.excerpt ? <span className="truncate text-[12.5px] text-[var(--ink-2)]">{item.excerpt}</span> : null}
        </div>
      </div>
      <div role="gridcell" className="hidden items-center gap-1 sm:flex">
        {tags.slice(0, 2).map((tag) => (
          <TagBadge key={tag} tag={tag} />
        ))}
      </div>
      <div role="gridcell" data-testid="item-time" className="w-[110px] flex-shrink-0 text-right text-[12.5px] text-[var(--ink-2)] max-sm:hidden">
        {item.type === 'smart' ? 'Live' : relativeTime(item.updated, ctx.now)}
      </div>
      <div role="gridcell" className="flex-shrink-0">
        <RowMenuButton item={item} context={ctx.names} onOpen={(anchor) => ctx.openMenu(item, anchor)} className="opacity-0 group-hover/item:opacity-100" />
      </div>
    </div>
  );
});

/** A heading between groups of rows: it stands before the item at `start`. */
export interface ListHeading {
  key: string;
  label: string;
  count: number;
  start: number;
}

interface ListModeProps {
  items: readonly Item[];
  scrollRef: RefObject<HTMLElement | null>;
  api: RefObject<ScrollApi | null>;
  gridProps: GridProps;
  onNearEnd: () => void;
  scrollMargin: number;
  /** Group headings (a page folder's grouped subpages); each takes a line of its own among the rows. */
  headings?: readonly ListHeading[];
}

const HEADING_HEIGHT = 36;

type Line = { heading: ListHeading } | { index: number };

function GroupHeading({ heading, top }: { heading: ListHeading; top: number }) {
  return (
    <div role="presentation" data-testid="subpage-group" style={{ height: HEADING_HEIGHT, transform: `translateY(${top}px)` }} className="absolute left-0 top-0 flex w-full items-end gap-2 border-b border-[var(--line)] bg-[var(--paper-2)] px-3 pb-1.5">
      <h3 className="min-w-0 truncate text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">{heading.label}</h3>
      <span className="rounded-full border border-[var(--line-2)] px-1.5 text-[11px] tabular-nums text-[var(--ink-2)]">{heading.count}</span>
    </div>
  );
}

export function ListMode({ items, scrollRef, api, gridProps, onNearEnd, scrollMargin, headings }: ListModeProps) {
  const rowHeight = rowHeights(useSettingsStore((s) => s.density)).list;
  // The lines of the list: the rows, with a heading line before each group's first row. `lineOf` maps an item index to its line for the keyboard.
  const { lines, lineOfItem } = useMemo(() => {
    const out: Line[] = [];
    const map: number[] = [];
    const byStart = new Map((headings ?? []).map((heading) => [heading.start, heading]));
    items.forEach((_, index) => {
      const heading = byStart.get(index);
      if (heading) out.push({ heading });
      map[index] = out.length;
      out.push({ index });
    });
    return { lines: out, lineOfItem: map };
  }, [items, headings]);
  const lineOf = useMemo(() => (index: number) => lineOfItem[index] ?? 0, [lineOfItem]);
  const size = useMemo(() => (line: number) => (lines[line] && 'heading' in lines[line] ? HEADING_HEIGHT : rowHeight), [lines, rowHeight]);
  const { rows, total } = useVirtualRows({ count: lines.length, size, scrollRef, columns: 1, api, onNearEnd, scrollMargin, lineOf });
  return (
    <div {...gridProps} className="group/grid overflow-clip rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)] outline-none">
      <div role="rowgroup" style={{ height: total }} className="relative">
        {rows.map((row) => {
          const line = lines[row.index];
          if (!line) return null;
          if ('heading' in line) return <GroupHeading key={`h-${line.heading.key}`} heading={line.heading} top={row.start} />;
          const item = items[line.index];
          return item ? <ListRow key={item.id} item={item} top={row.start} /> : null;
        })}
      </div>
    </div>
  );
}
