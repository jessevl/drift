/**
 * @file streak.ts
 * @description The journal's rhythm (pure): which days have an entry (pages named `YYYY-MM-DD.dpage`), the streak of consecutive days up to today, and the seven-day strip the Pages home draws. A streak that has not been broken yet today still counts: it runs to yesterday until today's entry is written.
 *
 * Used by: the journal card of the Pages home and Home's Journal card.
 */
import dayjs from 'dayjs';

const DAY_NAME = /^(\d{4}-\d{2}-\d{2})\.dpages?$/;

/** The days (`YYYY-MM-DD`) that have a journal page among the given page names. */
export function entryDays(names: readonly string[]): Set<string> {
  const days = new Set<string>();
  for (const name of names) {
    const match = DAY_NAME.exec(name);
    if (match?.[1] && dayjs(match[1]).format('YYYY-MM-DD') === match[1]) days.add(match[1]);
  }
  return days;
}

const iso = (day: dayjs.Dayjs): string => day.format('YYYY-MM-DD');

/** Consecutive days with an entry, counting back from today (or from yesterday while today is still empty). */
export function streakOf(days: ReadonlySet<string>, today: string): number {
  let cursor = dayjs(today, 'YYYY-MM-DD');
  if (!days.has(iso(cursor))) cursor = cursor.subtract(1, 'day');
  let count = 0;
  while (days.has(iso(cursor))) {
    count++;
    cursor = cursor.subtract(1, 'day');
  }
  return count;
}

export type StripState = 'written' | 'missed' | 'open';

export interface StripDay {
  day: string;
  /** One letter for the weekday, as in a calendar header. */
  letter: string;
  /** The day of the month. */
  date: number;
  /** `written` has an entry; `open` is today without one yet; `missed` is an earlier day without one. */
  state: StripState;
}

/** The seven days ending today, oldest first. */
export function weekStrip(days: ReadonlySet<string>, today: string): StripDay[] {
  const end = dayjs(today, 'YYYY-MM-DD');
  return Array.from({ length: 7 }, (_, offset) => {
    const day = end.subtract(6 - offset, 'day');
    const key = iso(day);
    const state: StripState = days.has(key) ? 'written' : key === today ? 'open' : 'missed';
    return { day: key, letter: day.format('dd').charAt(0), date: day.date(), state };
  });
}

/** Whether each of the `count` days ending today has an entry, oldest first (Home's fourteen-day strip). */
export function entryStrip(days: ReadonlySet<string>, today: string, count: number): boolean[] {
  const end = dayjs(today, 'YYYY-MM-DD');
  return Array.from({ length: count }, (_, offset) => days.has(iso(end.subtract(count - 1 - offset, 'day'))));
}

/** The newest day with an entry, or null. */
export function lastEntryDay(days: ReadonlySet<string>): string | null {
  let latest: string | null = null;
  for (const day of days) if (latest === null || day > latest) latest = day;
  return latest;
}
