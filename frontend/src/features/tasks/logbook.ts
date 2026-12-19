/**
 * @file logbook.ts
 * @description The numbers behind the weekly review and the Logbook: what was completed this week and what slipped (was due earlier this week and is still open), and the completed tasks grouped by the day they were done. Pure, so the rules are tested.
 * Used by: the Upcoming landing (the week line), the Logbook.
 */
import dayjs from 'dayjs';
import { mondayOf } from '@/lib/dateUtils';
import type { Task } from './types';

/** The local day (YYYY-MM-DD) a task was completed, or '' when it has no completion time. */
export function completedDay(task: Pick<Task, 'completedAt'>): string {
  return task.completedAt ? dayjs(task.completedAt).format('YYYY-MM-DD') : '';
}

/** The open tasks that were due on a day of this week that has passed (what "slipped" counts), for the Friday review. */
export function slippedTasks<T extends Pick<Task, 'completed' | 'dueDate'>>(tasks: readonly T[], todayISO: string): T[] {
  const monday = mondayOf(dayjs(todayISO)).format('YYYY-MM-DD');
  return tasks.filter((task) => !task.completed && task.dueDate !== undefined && task.dueDate.slice(0, 10) >= monday && task.dueDate.slice(0, 10) < todayISO);
}

/** "This week: N done · M slipped": done since Monday, slipped = open and due on a day of this week that has passed. */
export function weekSummary(tasks: readonly Pick<Task, 'completed' | 'completedAt' | 'dueDate'>[], todayISO: string): { done: number; slipped: number } {
  const monday = mondayOf(dayjs(todayISO)).format('YYYY-MM-DD');
  let done = 0;
  let slipped = 0;
  for (const task of tasks) {
    if (task.completed) {
      const day = completedDay(task);
      if (day !== '' && day >= monday && day <= todayISO) done += 1;
    } else if (task.dueDate && task.dueDate.slice(0, 10) >= monday && task.dueDate.slice(0, 10) < todayISO) {
      slipped += 1;
    }
  }
  return { done, slipped };
}

export interface LogbookDay {
  /** YYYY-MM-DD */
  day: string;
  tasks: Task[];
}

/** The completed tasks by the day they were done, newest day first and newest task first, from the last `days` days (today included). */
export function logbookDays(tasks: readonly Task[], todayISO: string, days: number): LogbookDay[] {
  const since = dayjs(todayISO).subtract(days - 1, 'day').format('YYYY-MM-DD');
  const byDay = new Map<string, Task[]>();
  for (const task of tasks) {
    if (!task.completed) continue;
    const day = completedDay(task);
    if (day === '' || day < since || day > todayISO) continue;
    byDay.set(day, [...(byDay.get(day) ?? []), task]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([day, list]) => ({ day, tasks: list.sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? '')) }));
}

/** How the Logbook names a day: Today, Yesterday, then "Mon 7 Dec". */
export function logbookDayLabel(day: string, todayISO: string): string {
  const diff = dayjs(todayISO).diff(dayjs(day), 'day');
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return dayjs(day).format('ddd D MMM');
}
