/**
 * @file weekLoad.ts
 * @description The week strip's numbers: the seven days (Monday to Sunday) around today, each with how many open tasks are due that day, the dots that load is drawn as (capped, so a heavy day does not run out of the button), and whether the day is past, today or ahead. Also the tasks completed today for the "Completed today" group. Pure, so it is tested.
 *
 * Used by: WeekStrip, the Today landing.
 */
import dayjs from 'dayjs';
import { mondayOf } from '@/lib/dateUtils';
import type { Task } from '../types';

/** More dots than this would not fit in a 50 px day button. */
export const MAX_LOAD_DOTS = 5;

export type DayKind = 'past' | 'today' | 'future';

export interface WeekDay {
  iso: string;
  /** Three-letter weekday, upper-cased by the style. */
  dow: string;
  /** Day of the month. */
  date: number;
  /** Open tasks due that day. */
  load: number;
  /** How many dots to draw: the load, capped. */
  dots: number;
  kind: DayKind;
}

/** The Monday-to-Sunday week that contains `todayISO`, with the load of each day counted from the open tasks. */
export function weekLoad(tasks: readonly Pick<Task, 'dueDate' | 'completed'>[], todayISO: string): WeekDay[] {
  const today = dayjs(todayISO).startOf('day');
  const monday = mondayOf(today);
  const counts = new Map<string, number>();
  for (const task of tasks) {
    if (task.completed || !task.dueDate) continue;
    counts.set(task.dueDate, (counts.get(task.dueDate) ?? 0) + 1);
  }
  return Array.from({ length: 7 }, (_, index) => {
    const day = monday.add(index, 'day');
    const iso = day.format('YYYY-MM-DD');
    const load = counts.get(iso) ?? 0;
    return {
      iso,
      dow: day.format('ddd'),
      date: day.date(),
      load,
      dots: Math.min(load, MAX_LOAD_DOTS),
      kind: iso === todayISO ? 'today' : iso < todayISO ? 'past' : 'future',
    };
  });
}

/** The tasks ticked off on `todayISO` (local day), newest first. */
export function completedOn(tasks: readonly Task[], todayISO: string): Task[] {
  return tasks
    .filter((task) => task.completed && task.completedAt && dayjs(task.completedAt).format('YYYY-MM-DD') === todayISO)
    .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
}
