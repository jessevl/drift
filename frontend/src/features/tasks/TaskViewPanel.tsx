/**
 * @file TaskViewPanel.tsx
 * @description The panel the Group, Sort and Filter tools of a Tasks view open under their button in the docked bar (on a phone, from the More menu): grouping with saved views and sections, the sort order, and the filters.
 * Merged from planneer@a73f6b2:frontend/src/components/layout/SortFilterViewBar.tsx and components/ui/SavedViewsBar.tsx
 *
 * Used by: `useTaskViewTools`.
 */
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList } from '@/items/ui/MenuList';
import { SavedViews } from './SavedViews';
import { filterEntries, sortEntries, viewEntries, type FilterMember } from './taskViewMenus';
import type { Panel, TaskViewToolsOptions } from './TaskViewTools';

/** A quiet outlined chip of the row under the title; it names its value, and a coral count says how many filters apply. */
interface TaskPanelProps extends Pick<TaskViewToolsOptions, 'view' | 'onChange' | 'onReset' | 'tags' | 'groupings' | 'saved' | 'onManageSections'> {
  members: readonly FilterMember[];
  panel: Panel;
  onClose: () => void;
}

export function TaskPanel({ panel, view, onChange, onReset, tags, members, groupings, saved, onManageSections, onClose: close }: TaskPanelProps) {
  if (panel.kind === 'sort') {
    return (
      <FloatingPanel anchor={panel.anchor} onClose={close} label="Sort by" role="menu">
        <MenuList entries={sortEntries(view, onChange)} onDone={close} />
      </FloatingPanel>
    );
  }
  if (panel.kind === 'filter') {
    return (
      <FloatingPanel anchor={panel.anchor} onClose={close} label="Filter tasks" role="menu">
        {/* The long list scrolls inside the panel; its lower edge fades, so a row is never cut mid-line, and the end of the list rests clear of the fade. */}
        <div data-testid="filter-scroll" className="max-h-[min(420px,calc(100dvh-180px))] overflow-y-auto pb-5 [mask-image:linear-gradient(to_bottom,#000_calc(100%-20px),transparent)]">
          <MenuList entries={filterEntries(view, tags, onChange, members)} onDone={close} />
        </div>
        {/* Every pick leaves the menu open, so several filters take one open; Done (or Escape, or a click outside) closes it. */}
        <div role="none" className="flex justify-end border-t border-[var(--line)] px-1 pt-1">
          <button
            type="button"
            onClick={close}
            className="h-[30px] rounded-[var(--radius-glyph)] px-3 text-[13px] font-semibold text-[var(--coral-ink)] outline-none pointer-coarse:h-11 hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          >
            Done
          </button>
        </div>
      </FloatingPanel>
    );
  }
  return (
    <FloatingPanel anchor={panel.anchor} onClose={close} label="Group and views" className="max-h-[480px] overflow-y-auto">
      <div className="w-[260px]">
        <MenuList entries={viewEntries({ view, onChange, groupings, onManageSections, onReset })} onDone={close} />
        {saved ? <SavedViews saved={saved} view={view} onClose={close} /> : null}
      </div>
    </FloatingPanel>
  );
}
