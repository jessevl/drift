/**
 * @file PhoneListHead.tsx
 * @description The head of a folder's listing on a phone: one 44 px line with the number of items at the left and the View button at the right, and the folder's description under it when it has one (a tap edits it; Details adds one). The View sheet holds what the desktop spreads over the docked bar and the pill row: the layout, the sort (a second tap on a field turns it around), folders first, the type to show, and the other filters.
 * The folder's name is in the phone bar; here it is the heading for screen readers.
 * Used by: ChildrenView (drive folders and the Drive's root, on a phone).
 */
import { useState } from 'react';
import { ITEM_TYPES, type ItemType } from '@/generated/itemTypes';
import type { Item, ViewSettings } from '@/items/types';
import type { PanelAnchor } from '@/items/ui/anchor';
import { PhoneViewButton, PhoneViewChips, PhoneViewSection, PhoneViewSegments, PhoneViewSheet, type PhoneViewChoice } from '@/items/ui/PhoneView';
import type { ResolvedView } from '@/items/viewSettings';
import { usePeopleStore } from '@/stores/peopleStore';
import { FilterChips } from './ContainerToolbar';
import { filterNames, TAB_LABELS } from './filterLabels';
import { Description } from './FolderHeader';
import { directionWords, pickSort, SORT_FIELDS, SORT_LABELS, SWITCH_MODES } from './viewModes';

type Counts = Record<ItemType | 'all', number>;

interface PhoneListHeadProps {
  name: string;
  /** Every item that is loaded, for the filters' choices. */
  items: readonly Item[];
  view: ResolvedView;
  onChange: (patch: Partial<ViewSettings>) => void;
  /** Items by type with the type filter left out; null while the server still has to say. */
  counts: Counts | null;
  /** How many rows show, said until the counts are known; null while the list itself is loading. */
  shown: number | null;
}

const itemsText = (count: number, of?: number) => `${of === undefined ? '' : `${count.toLocaleString()} of `}${(of ?? count).toLocaleString()} ${(of ?? count) === 1 ? 'item' : 'items'}`;

export function PhoneListHead({ name, items, view, onChange, counts, shown }: PhoneListHeadProps) {
  const [anchor, setAnchor] = useState<PanelAnchor | null>(null);
  const names = usePeopleStore((s) => s.names);
  const tab = view.filters.tab ?? 'all';
  const on = filterNames(view.filters, names);
  // The Visual layout is always newest first, whatever the other two sort by.
  const visual = view.mode === 'visual';
  const by = visual ? 'updated' : view.sort.by;
  const words = visual ? 'Newest first' : directionWords(view.sort);
  const label = on.length > 1 ? `${on.length} filters` : (on[0] ?? SORT_LABELS[by]);

  return (
    <div data-testid="phone-list-head">
      <h1 id="stage-title" className="sr-only">
        {name}
      </h1>
      <div className="flex h-11 items-center justify-between gap-3 pl-4 pr-1.5">
        <p className="min-w-0 truncate text-[13.5px] tabular-nums text-[var(--ink-2)]" data-testid="phone-list-count">
          {counts === null ? (shown === null ? '' : itemsText(shown)) : tab === 'all' ? itemsText(counts.all ?? 0) : itemsText(counts[tab] ?? 0, counts.all ?? 0)}
        </p>
        <PhoneViewButton label={label} spoken={on.length > 0 ? on.join(', ') : [SORT_LABELS[by], words].filter(Boolean).join(', ')} filtered={on.length > 0} open={anchor !== null} onOpen={setAnchor} />
      </div>
      {view.description ? (
        <div className="px-4 pb-1">
          <Description value={view.description} onSave={(description) => onChange({ description })} />
        </div>
      ) : null}
      {anchor ? (
        <PhoneViewSheet anchor={anchor} onClose={() => setAnchor(null)}>
          <ListViewOptions items={items} view={view} onChange={onChange} counts={counts} />
        </PhoneViewSheet>
      ) : null}
    </div>
  );
}

const LAYOUTS = SWITCH_MODES.map(({ mode, label, line }) => ({ id: mode, label, line }));

function ListViewOptions({ items, view, onChange, counts }: Omit<PhoneListHeadProps, 'name' | 'shown'>) {
  // The types on offer stay as they were while a new filter's counts are on their way, so no chip goes and comes back under the finger.
  const [atOpen] = useState(counts);
  const known: Partial<Counts> = counts ?? atOpen ?? {};
  const tab = view.filters.tab ?? 'all';
  const types: Array<PhoneViewChoice<ItemType | 'all'>> = [
    { id: 'all', label: 'All', count: known.all },
    ...ITEM_TYPES.filter((type) => (known[type] ?? 0) > 0 || type === tab).map((type) => ({ id: type, label: TAB_LABELS[type], count: known[type] ?? 0 })),
  ];
  const foldersFirst = view.sort.foldersFirst !== false;

  return (
    <>
      {/* The subpage list is no choice in the drive; it reads as List. */}
      <PhoneViewSegments label="Layout" options={LAYOUTS} value={view.mode === 'list' ? 'table' : view.mode} onChange={(mode) => onChange({ mode })} />
      <PhoneViewSection title="Sort by">
        {view.mode === 'visual' ? (
          <p className="text-sm text-[var(--ink-2)]">Visual always shows the newest first.</p>
        ) : (
          <div role="group" aria-label="Sort by" className="flex flex-col divide-y divide-[var(--line)]">
            {SORT_FIELDS.map((field) => {
              const current = view.sort.by === field;
              return (
                <button
                  key={field}
                  type="button"
                  aria-pressed={current}
                  onClick={() => onChange({ sort: pickSort(view.sort, field) })}
                  className={`flex h-[46px] items-center justify-between text-left text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${current ? 'font-semibold' : ''}`}
                >
                  {SORT_LABELS[field]}{' '}
                  {current ? <span className="text-[13.5px] font-medium text-[var(--coral-ink)]">{directionWords(view.sort) || 'On'}</span> : null}
                </button>
              );
            })}
            <button
              type="button"
              role="switch"
              aria-checked={foldersFirst}
              onClick={() => onChange({ sort: { by: view.sort.by, dir: view.sort.dir, ...(foldersFirst ? { foldersFirst: false } : {}) } })}
              className="flex h-[46px] items-center justify-between text-left text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              Folders first
              <span aria-hidden="true" className={`relative h-[22px] w-[38px] flex-none rounded-full transition-colors ${foldersFirst ? 'bg-[var(--coral)]' : 'bg-[var(--line-2)]'}`}>
                <span className={`absolute top-[2px] h-[18px] w-[18px] rounded-full bg-[var(--paper)] shadow-[var(--shadow-pill)] transition-[left] ${foldersFirst ? 'left-[18px]' : 'left-[2px]'}`} />
              </span>
            </button>
          </div>
        )}
      </PhoneViewSection>
      <PhoneViewSection title="Show">
        <PhoneViewChips label="Show" choices={types} value={tab} onChange={(next) => onChange({ filters: { ...view.filters, tab: next } })} />
        <FilterChips items={items} filters={view.filters} onChange={(filters) => onChange({ filters })} />
      </PhoneViewSection>
    </>
  );
}
