/**
 * @file TaskGroupHeader.tsx
 * @description The header above a group of tasks: a chevron that folds the group, the kicker (`--coral-ink` for Overdue), the count, a date range for date groups, and a + that adds a task to the group.
 * Based on planneer@a73f6b2:frontend/src/components/ui/SectionHeader.tsx
 *
 * Used by: the list and table modes.
 */
import { ChevronDown, Plus } from '@/items/icons/lucide';
import type { Dayjs } from 'dayjs';
import { getDateGroupSubtitle, type DateGroupKey } from '@/lib/dateGroups';
import type { TaskGroup } from '@/stores/selectors/tasks';
import { sectionTintStyle } from './sectionTint';
import type { GroupBy } from './viewConfig';
import { strokeOf } from '@frameer/lib/hues';

interface TaskGroupHeaderProps {
  group: TaskGroup;
  groupBy: GroupBy;
  upcoming?: boolean;
  today: Dayjs;
  open: boolean;
  /** The first group sits closer to what is above it. */
  first: boolean;
  headingId: string;
  onToggle: () => void;
  onAdd?: (() => void) | undefined;
}

export function TaskGroupHeader({ group, groupBy, upcoming = false, today, open, first, headingId, onToggle, onAdd }: TaskGroupHeaderProps) {
  const subtitle = groupBy === 'date' ? getDateGroupSubtitle(group.key as DateGroupKey, today, upcoming) : null;
  const overdue = groupBy === 'date' && group.key === 'overdue';
  return (
    <div style={sectionTintStyle(group.color)} className={`flex items-center gap-2.5 ${group.color ? 'rounded-[var(--radius-list)] px-1 py-1' : ''} ${first ? 'mb-2.5 mt-1' : 'mb-2.5 mt-5'}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${open ? 'Collapse' : 'Expand'} ${group.label}`}
        onClick={onToggle}
        // On a phone the box itself is 44 px (a thumb's target), with margins that keep the header's 24 px line.
        className="flex h-6 w-6 flex-shrink-0 items-center max-md:-m-2.5 max-md:h-11 max-md:w-11 justify-center rounded-md text-[var(--ink-3)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      >
        <ChevronDown className={`h-[15px] w-[15px] transition-transform ${open ? '' : '-rotate-90'}`} strokeWidth={1.7} aria-hidden="true" />
      </button>
      <h2 id={headingId} className={`flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] ${overdue ? 'text-[var(--coral-ink)]' : 'text-[var(--ink-2)]'}`}>
        {group.color ? <span className="h-2 w-2 rounded-full" style={{ backgroundColor: strokeOf(group.color) }} aria-hidden="true" /> : null}
        {group.label}
      </h2>
      <span className="text-[12.5px] tabular-nums text-[var(--ink-2)]">{group.tasks.length}</span>
      {subtitle ? <span data-testid="group-date" className="text-[12.5px] text-[var(--ink-2)]">{subtitle}</span> : null}
      <span className="flex-1" />
      {onAdd ? (
        <button
          type="button"
          aria-label={`Add task to ${group.label}`}
          onClick={onAdd}
          // On a phone a 44 px square: a round box would leave its corners to the header (a hit test follows the radius).
          className="flex h-[30px] w-[30px] items-center justify-center max-md:-m-[7px] max-md:h-11 max-md:w-11 rounded-full max-md:rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
        >
          <Plus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
