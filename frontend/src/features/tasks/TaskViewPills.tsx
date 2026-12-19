/**
 * @file TaskViewPills.tsx
 * @description The four landing views (Inbox, Today, Upcoming, All tasks) as tab pills with their counts, for phones where the Tasks pane is a drawer. On desktop the pane lists them.
 * Ported from planneer@a73f6b2:frontend/src/components/tasks/TaskViewPills.tsx
 *
 * Styled like the tab pills of the drive listing (36 px, bordered, a count chip). Each pill is a link.
 * Used by: the tasks landing, on phones.
 */
import { CalendarDays, Inbox, Layers, Sun, type LucideIcon } from '@/items/icons/lucide';
import { AppLink } from '@frameer/shell/AppLink';
import { TASK_FILTERS, type TaskFilter } from '@/app/shell/views';
import { todayCountLabel, type TaskCounts } from '@/stores/selectors/tasks';

const PILLS: Record<TaskFilter, { label: string; icon: LucideIcon }> = {
  inbox: { label: 'Inbox', icon: Inbox },
  today: { label: 'Today', icon: Sun },
  upcoming: { label: 'Upcoming', icon: CalendarDays },
  all: { label: 'All tasks', icon: Layers },
};

export function TaskViewPills({ active, counts }: { active: TaskFilter; counts: TaskCounts }) {
  return (
    <nav aria-label="Task filters" className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {TASK_FILTERS.map((filter) => {
        const { label, icon: Icon } = PILLS[filter];
        const selected = filter === active;
        return (
          <AppLink
            key={filter}
            href={`/tasks/${filter}`}
            aria-current={selected ? 'page' : undefined}
            className={`flex h-11 flex-none items-center gap-2 rounded-[var(--radius-tab)] border border-[var(--line-2)] px-3 text-sm font-medium text-[var(--ink)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${selected ? 'bg-[var(--active)]' : 'bg-[var(--paper)] hover:bg-[var(--hover)]'}`}
          >
            <Icon className="h-4 w-4 text-[var(--ink-2)]" strokeWidth={1.7} aria-hidden="true" />
            {label}
            {/* Today's count is due today plus overdue: it says so (the header shows the day's own number). */}
            <span title={filter === 'today' ? todayCountLabel(counts) : undefined} className="inline-flex h-5 min-w-[22px] items-center justify-center rounded-[7px] border border-[var(--line-2)] px-[5px] text-[11.5px] tabular-nums text-[var(--ink-2)]">
              <span aria-hidden={filter === 'today' ? true : undefined}>{counts[filter]}</span>
              {filter === 'today' ? <span className="sr-only">{todayCountLabel(counts)}</span> : null}
            </span>
          </AppLink>
        );
      })}
    </nav>
  );
}
