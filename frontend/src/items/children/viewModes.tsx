/**
 * @file viewModes.tsx
 * @description What the listing's menus are made of: the display switch (List, Grid and Visual as icon-only segments drawn in Drift line), the table's column labels, and the Sort pill (its label and the entries of its menu: the field, then the direction).
 * Merged from planneer@a73f6b2:frontend/src/components/layout/SortFilterViewBar.tsx, components/ui/SavedViewsBar.tsx and ViewSwitcher
 *
 * Used by: ChildrenView, PhoneListHead, ColumnsPanel, the task view menus.
 */
import type { LucideIcon } from '@/items/icons/lucide';
import type { LineName } from '@frameer/icons/LineIcon';
import type { ColumnId, ResolvedView } from '@/items/viewSettings';
import type { ChildrenMode, SortField, SortSpec, ViewSettings } from '@/items/types';
import type { MenuEntry } from '@/items/ui/MenuList';

/** What the drive's display switch offers, as the designs name them ("List" is the table; Grid is the tiles drawing). */
export const SWITCH_MODES: ReadonlyArray<{ mode: Exclude<ChildrenMode, 'list'>; label: string; line: LineName }> = [
  { mode: 'table', label: 'List', line: 'list' },
  { mode: 'grid', label: 'Grid', line: 'allboards' },
  { mode: 'visual', label: 'Visual', line: 'visual' },
];
export const COLUMN_LABELS: Record<ColumnId, string> = { people: 'People', tags: 'Tags', modified: 'Modified', size: 'Size', type: 'Type', created: 'Created' };
export const SORT_LABELS: Record<SortField, string> = { name: 'Name', updated: 'Modified', created: 'Created', kind: 'Kind', size: 'Size', order: 'Manual order' };

/** The fields a listing can be sorted by, in the order the menus list them. */
export const SORT_FIELDS: readonly SortField[] = ['name', 'updated', 'created', 'size', 'kind', 'order'];

export const menuIcon = (Icon: LucideIcon) => <Icon className="h-4 w-4" strokeWidth={1.7} />;

type OnChange = (patch: Partial<ViewSettings>) => void;

/** The words for a field's two directions, first the ascending one: "Oldest first" and "Newest first" for dates, A to Z for names and kinds. */
const DIRECTION_WORDS: Record<SortField, { asc: string; desc: string; short: { asc: string; desc: string } } | null> = {
  name: { asc: 'A to Z', desc: 'Z to A', short: { asc: 'A to Z', desc: 'Z to A' } },
  updated: { asc: 'Oldest first', desc: 'Newest first', short: { asc: 'oldest', desc: 'newest' } },
  created: { asc: 'Oldest first', desc: 'Newest first', short: { asc: 'oldest', desc: 'newest' } },
  kind: { asc: 'A to Z', desc: 'Z to A', short: { asc: 'A to Z', desc: 'Z to A' } },
  size: { asc: 'Smallest first', desc: 'Largest first', short: { asc: 'smallest', desc: 'largest' } },
  order: null,
};

/** What the Sort pill says: the field and the direction ("Modified · newest"); the manual order has no direction. */
export function sortLabel(sort: SortSpec): string {
  const words = DIRECTION_WORDS[sort.by];
  return words ? `${SORT_LABELS[sort.by]} · ${words.short[sort.dir]}` : SORT_LABELS[sort.by];
}

/** The direction in full ("Newest first"); '' for the manual order, which has none. */
export const directionWords = (sort: SortSpec): string => DIRECTION_WORDS[sort.by]?.[sort.dir] ?? '';

/** The newest or largest first is where a new field starts for the dates; the others start ascending. */
const STARTS_DESCENDING: ReadonlySet<SortField> = new Set(['updated', 'created']);

/** The sort after a tap on a field where the field and its direction are one control: another field starts in its own direction, the current one turns around. */
export function pickSort(sort: SortSpec, by: SortField): SortSpec {
  const flipped = sort.dir === 'asc' ? 'desc' : 'asc';
  return { by, dir: sort.by === by ? flipped : STARTS_DESCENDING.has(by) ? 'desc' : 'asc', ...(sort.foldersFirst === false ? { foldersFirst: false } : {}) };
}

/**
 * The Sort menu of the Drive: "Sort by" with the fields (the current one checked), the direction as a segmented
 * control (the words of the field: Oldest and Newest first for dates; the manual order has none), and the "Folders first" switch.
 */
export function sortEntries(view: ResolvedView, onChange: OnChange): MenuEntry[] {
  const words = DIRECTION_WORDS[view.sort.by];
  const foldersFirst = view.sort.foldersFirst !== false;
  const keep = view.sort.foldersFirst === false ? { foldersFirst: false } : {};
  const direction: MenuEntry[] = words
    ? [
        {
          id: 'sort-direction',
          label: 'Direction',
          divider: true,
          onSelect: () => undefined,
          segments: {
            value: view.sort.dir,
            options: [
              { id: 'asc', label: words.asc },
              { id: 'desc', label: words.desc },
            ],
            onPick: (dir) => onChange({ sort: { ...view.sort, dir: dir === 'desc' ? 'desc' : 'asc' } }),
          },
        },
      ]
    : [];
  return [
    ...SORT_FIELDS.map((by, index) => ({
      id: `sort-${by}`,
      label: SORT_LABELS[by],
      heading: index === 0 ? 'Sort by' : undefined,
      checked: view.sort.by === by,
      onSelect: () => onChange({ sort: { by, dir: view.sort.by === by ? view.sort.dir : STARTS_DESCENDING.has(by) ? 'desc' : 'asc', ...keep } }),
    })),
    ...direction,
    {
      id: 'sort-folders-first',
      label: 'Folders first',
      divider: true,
      keepOpen: true,
      toggle: { on: foldersFirst },
      onSelect: () => onChange({ sort: { by: view.sort.by, dir: view.sort.dir, ...(foldersFirst ? { foldersFirst: false } : {}) } }),
    },
  ];
}
