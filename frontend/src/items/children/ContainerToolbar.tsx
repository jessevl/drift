/**
 * @file ContainerToolbar.tsx
 * @description The row above a listing: tab pills that filter by type with counts, and (when the filter tool is on or a filter is applied) the filter chips for type, modified date, people and tags. The Filter pill opens the other filters and the Sort pill sits right of it (field and direction); the display modes are the docked bar's switch.
 * Merged from planneer@a73f6b2:frontend/src/components/layout/SortFilterViewBar.tsx and components/ui/SavedViewsBar.tsx
 *
 * Used by: ChildrenView.
 */
import { useState, type ReactNode } from 'react';
import { ChevronDown, X } from '@/items/icons/lucide';
import { LineIcon, type LineName } from '@frameer/icons/LineIcon';
import { ITEM_TYPES, type ItemType } from '@/generated/itemTypes';
import { collectKinds, collectPeople, collectTags } from '@/items/filters';
import { kindLabel } from '@/items/glyphKinds';
import { getTypeDef } from '@/items/registry';
import type { Item } from '@/items/types';
import { MODIFIED_RANGES, type ItemFilters, type ModifiedRange } from '@/items/viewSettings';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { usePeopleStore } from '@/stores/peopleStore';

const TAB_LABELS: Record<ItemType, string> = { folder: 'Folders', page: 'Pages', tasks: 'Task lists', whiteboard: 'Whiteboards', base: 'Bases', smart: 'Smart folders', album: 'Albums', file: 'Files' };
const MODIFIED_LABELS: Record<ModifiedRange, string> = { any: 'Any time', today: 'Today', week: 'Past 7 days', month: 'Past 30 days', year: 'Past year' };

interface TabPillsProps {
  counts: Record<ItemType | 'all', number>;
  active: ItemType | 'all';
  onChange: (tab: ItemType | 'all') => void;
  /** Adds the Filter pill that opens the other filters. */
  onMore?: () => void;
  /** Controls right of the Filter pill (Sort). */
  afterFilter?: ReactNode;
  /** Quiet controls at the right end of the row (Columns). */
  trailing?: ReactNode;
}

/** One pill per type that has items (and the active one), each with its count. */
export function TabPills({ counts, active, onChange, onMore, afterFilter, trailing }: TabPillsProps) {
  const tabs: Array<ItemType | 'all'> = ['all', ...ITEM_TYPES.filter((type) => (counts[type] ?? 0) > 0 || type === active)];
  return (
    <div role="group" aria-label="Filter by type" className="flex items-center gap-2 md:flex-wrap max-md:overflow-x-auto max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden">
      {tabs.map((tab) => {
        const selected = tab === active;
        const Icon = tab === 'all' ? null : getTypeDef(tab).icon({ type: tab, name: '', mime: '' });
        return (
          <button
            key={tab}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(tab)}
            className={`flex h-11 flex-none items-center gap-2 rounded-[var(--radius-tab)] md:h-9 border border-[var(--line-2)] px-3 text-sm font-medium text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
              selected ? 'bg-[var(--active)]' : 'bg-[var(--paper)] hover:bg-[var(--hover)]'
            }`}
          >
            {Icon ? <Icon className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" /> : null}
            {tab === 'all' ? 'All' : TAB_LABELS[tab]}
            <span className="inline-flex h-5 min-w-[22px] items-center justify-center rounded-[7px] border border-[var(--line-2)] px-[5px] text-[11.5px] tabular-nums text-[var(--ink-2)]">{counts[tab] ?? 0}</span>
          </button>
        );
      })}
      {onMore ? (
        <button
          type="button"
          onClick={onMore}
          className="flex h-11 flex-none items-center gap-1.5 rounded-[var(--radius-tab)] border border-[var(--line-2)] px-3 text-sm font-medium text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:h-9"
        >
          <LineIcon name="filter" size={16} inherit />
          Filter
        </button>
      ) : null}
      {afterFilter}
      {trailing ? <div className="ml-auto flex flex-none items-center gap-2 max-md:hidden">{trailing}</div> : null}
    </div>
  );
}

/** A quiet outlined pill in the tab row (Sort, Columns): opens a menu under itself. `line` puts a Drift drawing before the label; `name` is the spoken name when the label is a value ("Modified · newest"). */
export function ToolbarPill({ label, open, onClick, line, name }: { label: string; open: boolean; onClick: (anchor: PanelAnchor) => void; line?: LineName; name?: string }) {
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-expanded={open}
      aria-label={name}
      onClick={(event) => onClick(anchorOf(event.currentTarget))}
      className="flex h-11 flex-none items-center gap-1.5 rounded-[var(--radius-tab)] border border-[var(--line-2)] px-3 text-sm font-medium text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] md:h-9"
    >
      {line ? <LineIcon name={line} size={16} inherit /> : null}
      {label}
      <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
}

export type ChipId = 'kinds' | 'modified' | 'people' | 'tags';

interface FilterChipsProps {
  items: readonly Item[];
  filters: ItemFilters;
  onChange: (filters: ItemFilters) => void;
  /** Offers only these chips (a page folder's subpages are all pages, so Type is no use there). */
  only?: readonly ChipId[];
}

function toggled<T>(list: readonly T[] | undefined, value: T): T[] {
  const current = list ?? [];
  return current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
}

/** The filter chips: each opens a list of the values present in the folder. */
export function FilterChips({ items, filters, onChange, only }: FilterChipsProps) {
  const [open, setOpen] = useState<{ chip: ChipId; anchor: PanelAnchor } | null>(null);
  const names = usePeopleStore((s) => s.names);

  const chips: Array<{ id: ChipId; label: string; value: string | null; entries: MenuEntry[] }> = [
    {
      id: 'kinds',
      label: 'Type',
      value: filters.kinds?.length ? filters.kinds.map(kindLabel).join(', ') : null,
      entries: collectKinds(items).map((kind) => ({
        id: kind,
        label: kindLabel(kind),
        checked: filters.kinds?.includes(kind) ?? false,
        keepOpen: true,
        onSelect: () => onChange({ ...filters, kinds: toggled(filters.kinds, kind) }),
      })),
    },
    {
      id: 'modified',
      label: 'Modified',
      value: filters.modified && filters.modified !== 'any' ? MODIFIED_LABELS[filters.modified] : null,
      entries: MODIFIED_RANGES.map((range) => ({
        id: range,
        label: MODIFIED_LABELS[range],
        checked: (filters.modified ?? 'any') === range,
        onSelect: () => onChange({ ...filters, modified: range }),
      })),
    },
    {
      id: 'people',
      label: 'People',
      value: filters.people?.length ? filters.people.map((id) => names[id] ?? 'Someone').join(', ') : null,
      entries: collectPeople(items).map((id) => ({
        id,
        label: names[id] ?? 'Someone',
        checked: filters.people?.includes(id) ?? false,
        keepOpen: true,
        onSelect: () => onChange({ ...filters, people: toggled(filters.people, id) }),
      })),
    },
    {
      id: 'tags',
      label: 'Tags',
      value: filters.tags?.length ? filters.tags.join(', ') : null,
      entries: collectTags(items).map((tag) => ({
        id: tag,
        label: tag,
        checked: filters.tags?.includes(tag) ?? false,
        keepOpen: true,
        onSelect: () => onChange({ ...filters, tags: toggled(filters.tags, tag) }),
      })),
    },
  ];
  const shown = only ? chips.filter((chip) => only.includes(chip.id)) : chips;
  const current = chips.find((chip) => chip.id === open?.chip);
  const applied = chips.some((chip) => chip.value !== null) || (filters.tab !== undefined && filters.tab !== 'all');

  return (
    <div role="group" aria-label="Filters" className="flex flex-wrap items-center gap-1.5">
      {shown.map((chip) => (
        <button
          key={chip.id}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open?.chip === chip.id}
          onClick={(event) => setOpen({ chip: chip.id, anchor: anchorOf(event.currentTarget) })}
          className={`flex h-8 max-w-[220px] items-center gap-1.5 rounded-full border px-3 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${
            chip.value ? 'border-[var(--coral-line)] bg-[var(--coral-soft)] text-[var(--ink)]' : 'border-[var(--line-2)] text-[var(--ink-2)] hover:bg-[var(--hover)]'
          }`}
        >
          <span className="truncate">{chip.value ? `${chip.label}: ${chip.value}` : chip.label}</span>
          <ChevronDown className="h-3.5 w-3.5 flex-shrink-0" strokeWidth={1.7} aria-hidden="true" />
        </button>
      ))}
      {applied ? (
        <button
          type="button"
          onClick={() => onChange({})}
          className="flex h-8 items-center gap-1 rounded-full px-2.5 text-[13px] text-[var(--ink-2)] outline-none hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
          Clear filters
        </button>
      ) : null}
      {open && current ? (
        <FloatingPanel anchor={open.anchor} onClose={() => setOpen(null)} label={`${current.label} filter`} role="menu" className="max-h-[320px] overflow-y-auto">
          {current.entries.length > 0 ? (
            <MenuList entries={current.entries} onDone={() => setOpen(null)} />
          ) : (
            <p className="px-3 py-3 text-sm text-[var(--ink-2)]">Nothing to filter by here yet.</p>
          )}
        </FloatingPanel>
      ) : null}
    </div>
  );
}
