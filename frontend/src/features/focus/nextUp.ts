/**
 * @file nextUp.ts
 * @description What the focus screen offers after the task in focus: the first open task due today or earlier that is not the one in focus, and the quiet line under it ("Overdue · 10 min estimate"). Pure, so it is tested.
 *
 * Used by: the full-screen focus timer.
 */
import type { Task } from '@/features/tasks/types';
import { formatDuration } from '@/lib/taskTime';

/** The first of the due tasks (already in the order the timer offers them) that is open and not in focus. */
export function nextUpAfter(due: readonly Task[], focusTaskId: string | null): Task | undefined {
  return due.find((task) => !task.completed && task.id !== focusTaskId);
}

/** "Overdue", "Today" or "Today 10:00", then the planned length when the task has one: "Overdue · 10m estimate". */
export function nextUpMeta(task: Task, todayISO: string, formatTime: (minutes: number) => string): string {
  const day = (task.dueDate ?? '').slice(0, 10);
  const when = day !== '' && day < todayISO ? 'Overdue' : task.dueTime === undefined ? 'Today' : `Today ${formatTime(task.dueTime)}`;
  return task.durationMinutes === undefined ? when : `${when} · ${formatDuration(task.durationMinutes)} estimate`;
}
