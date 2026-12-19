/**
 * @file TaskListPreview.tsx
 * @description The Preview of a `.dtasks` file (side panel, Quick Look): how many tasks are open, overdue and done, and the next open tasks by due date.
 * Based on planneer@a73f6b2:frontend/src/stores/tasksStore.ts (selectTaskPreviewStatsByPage)
 *
 * Used by: the preview slot of the `tasks` type.
 */
import { useMemo } from 'react';
import { getTodayISO } from '@/lib/dateUtils';
import { nextTasks, taskListStats } from '@/stores/selectors/tasks';
import { useTaskList } from '@/stores/tasksStore';
import { DateBadge } from './ui/DateBadge';

export function TaskListPreview({ itemId }: { itemId: string }) {
  const all = useTaskList();
  const today = getTodayISO();
  const mine = useMemo(() => all.filter((t) => t.list === itemId), [all, itemId]);
  const stats = useMemo(() => taskListStats(mine, today), [mine, today]);
  const next = useMemo(() => nextTasks(mine, 4), [mine]);
  const figures: Array<[string, number]> = [
    ['Open', stats.open],
    ['Overdue', stats.overdue],
    ['Done', stats.done],
  ];
  return (
    <div className="flex flex-col gap-3" data-testid="task-list-preview">
      <dl className="grid grid-cols-3 gap-2">
        {figures.map(([label, value]) => (
          <div key={label} className="rounded-[var(--radius-thumb)] border border-[var(--line)] bg-[var(--paper-2)] px-3 py-2">
            <dd className="text-lg font-semibold tabular-nums text-[var(--ink)]">{value}</dd>
            <dt className="text-xs text-[var(--ink-2)]">{label}</dt>
          </div>
        ))}
      </dl>
      {next.length > 0 ? (
        <ul aria-label="Next tasks" className="overflow-hidden rounded-[var(--radius-thumb)] border border-[var(--line)] bg-[var(--paper)]">
          {next.map((task, i) => (
            <li key={task.id} className={`flex items-center justify-between gap-3 px-3 py-2 text-sm ${i < next.length - 1 ? 'border-b border-[var(--line)]' : ''}`}>
              <span className="min-w-0 truncate text-[var(--ink)]">{task.title}</span>
              <DateBadge date={task.dueDate} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-[var(--ink-2)]">No open tasks.</p>
      )}
    </div>
  );
}
