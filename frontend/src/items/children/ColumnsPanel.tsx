/**
 * @file ColumnsPanel.tsx
 * @description The Columns menu of the list: which optional columns the table shows. The display modes are the docked bar's switch.
 * Merged from planneer@a73f6b2:frontend/src/components/ui/SavedViewsBar.tsx and ViewSwitcher
 *
 * A table too narrow for every checked column hides the lowest-priority ones, so checking a column that would not fit unchecks the
 * lowest-ranking others until it shows (`makeRoomFor`); the open menu shows which ones gave way.
 *
 * Used by: ChildrenView (the list mode only).
 */
import { COLUMN_IDS, type ResolvedView } from '@/items/viewSettings';
import type { ViewSettings } from '@/items/types';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import { makeRoomFor } from './layout';
import { COLUMN_LABELS } from './viewModes';

interface ColumnsPanelProps {
  view: ResolvedView;
  /** The width of the table, which decides how many columns show. */
  width: number;
  onChange: (patch: Partial<ViewSettings>) => void;
  onClose: () => void;
}

/** One checkable row per optional column. */
export function ColumnsPanel({ view, width, onChange, onClose }: ColumnsPanelProps) {
  const columns: MenuEntry[] = COLUMN_IDS.map((column, index) => ({
    id: `column-${column}`,
    label: COLUMN_LABELS[column],
    checked: view.columns.includes(column),
    keepOpen: true,
    heading: index === 0 ? 'Columns' : undefined,
    onSelect: () =>
      onChange({ columns: view.columns.includes(column) ? view.columns.filter((id) => id !== column) : makeRoomFor(view.columns, column, width) }),
  }));
  return (
    <div className="flex w-[220px] flex-col">
      <MenuList entries={columns} onDone={onClose} />
    </div>
  );
}
