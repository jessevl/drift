/**
 * @file upcomingDay.ts
 * @description The search of `/tasks/$filter`: `?day=YYYY-MM-DD` on Upcoming (the day the week strip points at, kept in the URL so back and forward move between days) and `?view=sv_...` (a saved view of the landing view). `parseTasksSearch` is the route's validator; it drops anything that is not a real date or view id.
 *
 * Used by: the `/tasks/$filter` route.
 */
import dayjs from 'dayjs';

export interface TasksSearch {
  day?: string;
  /** A saved view of the landing view (`sv_...`). */
  view?: string;
  /** The open task (`?task=<id>`), kept so Back closes it and a reload reopens it. */
  task?: string;
}

/** Keeps `day` only when it is a valid `YYYY-MM-DD`, so a hand-edited link cannot reach the list. */
export function parseTasksSearch(raw: Record<string, unknown>): TasksSearch {
  const day = raw.day;
  const out: TasksSearch = {};
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && dayjs(day).format('YYYY-MM-DD') === day) out.day = day;
  if (typeof raw.view === 'string' && /^sv_[a-z0-9_]{1,40}$/.test(raw.view)) out.view = raw.view;
  if (typeof raw.task === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(raw.task)) out.task = raw.task;
  return out;
}
