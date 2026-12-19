/**
 * @file TaskListTile.tsx
 * @description The picture of a task list on Home's "Jump back in": a progress ring with the percentage, "4 of 16 done", and how many tasks are due today.
 * Based on docs/design/README.md
 *
 * Used by: the type registry's `Tile` slot for task lists.
 */
import { useMemo } from 'react';
import { getTodayISO } from '@/lib/dateUtils';
import { useTaskList } from '@/stores/tasksStore';
import { taskListStats } from '@/stores/selectors/tasks';

const RADIUS = 26;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function TaskListTile({ itemId }: { itemId: string }) {
  const all = useTaskList();
  const today = getTodayISO();
  const { done, total, dueToday } = useMemo(() => {
    const own = all.filter((task) => task.list === itemId);
    const stats = taskListStats(own, today);
    return { done: stats.done, total: stats.done + stats.open, dueToday: own.filter((task) => !task.completed && (task.dueDate ?? '').slice(0, 10) === today).length };
  }, [all, itemId, today]);
  const fraction = total === 0 ? 0 : done / total;

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-2 text-center">
      <svg width="64" height="64" viewBox="0 0 64 64" role="img" aria-label={total === 0 ? 'No tasks' : `${done} of ${total} tasks done`} className="flex-none">
        <circle cx="32" cy="32" r={RADIUS} fill="none" stroke="var(--paper-3)" strokeWidth="6" />
        <circle
          cx="32"
          cy="32"
          r={RADIUS}
          fill="none"
          stroke="var(--coral)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - fraction)}
          transform="rotate(-90 32 32)"
          style={{ transition: 'stroke-dashoffset var(--dur-gentle) var(--spring)' }}
        />
        <text x="32" y="36" textAnchor="middle" fontSize="13" fontWeight="650" fill="var(--ink)">
          {Math.round(fraction * 100)}%
        </text>
      </svg>
      <div className="flex min-w-0 flex-col gap-0.5 whitespace-nowrap text-xs text-[var(--ink-2)]">
        <span className="tabular-nums">{total === 0 ? 'No tasks' : `${done} of ${total} done`}</span>
        {dueToday > 0 ? <span className="font-medium text-[var(--coral-ink)]">{dueToday} due today</span> : null}
      </div>
    </div>
  );
}
