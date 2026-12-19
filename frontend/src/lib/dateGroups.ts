/**
 * @file dateGroups.ts
 * @description Date grouping and categorization utilities
 *
 * Weeks run Monday to Sunday (`mondayOf` and `sundayOf` in dateUtils are the one definition).
 *
 * Date grouping for tasks (the page "updated" groups stay with the page listings, which need them):
 * - Overdue, Today, Tomorrow, This Week, Next Week, Later, Not Planned
 * - Upcoming's own set: a group for every day from tomorrow to Sunday (`day:YYYY-MM-DD`, empty ones included, so each is a place to drop), then Next week, Later, Not planned
 * - categorizeDateGroup(): Determine which group a due date belongs to
 * - dateGroupToDate(): Convert group key to ISO date (for drag-drop)
 * - getDateGroupSubtitle(): Human-readable date range ("Nov 25 - Dec 1")
 *
 * Used by: the task selectors, the task list and board views.
 *
 * Ported from planneer@a73f6b2:frontend/src/lib/dateGroups.ts
 */
import dayjs, { Dayjs } from 'dayjs';
import isSameOrBefore from 'dayjs/plugin/isSameOrBefore';
import weekday from 'dayjs/plugin/weekday';
import { sundayOf } from './dateUtils';

dayjs.extend(isSameOrBefore);
dayjs.extend(weekday);

export type DateGroupKey = 'overdue' | 'today' | 'tomorrow' | 'thisWeek' | 'nextWeek' | 'later' | 'notPlanned' | `day:${string}`;

const DAY_PREFIX = 'day:';
export const dayGroupKey = (iso: string): DateGroupKey => `${DAY_PREFIX}${iso}`;
/** The date of a `day:` group key, or null for the other keys. */
export const dayOfGroupKey = (key: string): string | null => (key.startsWith(DAY_PREFIX) ? key.slice(DAY_PREFIX.length) : null);

export interface DateGroup {
  key: DateGroupKey;
  label: string;
}

export const DATE_GROUPS: DateGroup[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Today' },
  { key: 'tomorrow', label: 'Tomorrow' },
  { key: 'thisWeek', label: 'This week' },
  { key: 'nextWeek', label: 'Next week' },
  { key: 'later', label: 'Later' },
  { key: 'notPlanned', label: 'Not planned' },
];

/**
 * Categorizes a task's due date into a date group.
 * 
 * @param dueDate - The due date string (YYYY-MM-DD) or undefined
 * @param today - The reference date (defaults to today)
 * @returns The date group key
 */
export function categorizeDateGroup(dueDate: string | undefined, today: Dayjs): DateGroupKey {
  if (!dueDate) return 'notPlanned';

  const taskDate = dayjs(dueDate).startOf('day');
  const todayStart = today.startOf('day');
  const daysAway = taskDate.diff(todayStart, 'day');

  if (daysAway < 0) return 'overdue';
  if (daysAway === 0) return 'today';
  if (daysAway === 1) return 'tomorrow';

  // This week: remaining days in the current calendar week (up to end of week)
  const endOfThisWeek = sundayOf(todayStart);
  if (taskDate.isSameOrBefore(endOfThisWeek, 'day')) {
    return 'thisWeek';
  }

  // Next week: the next calendar week
  const startOfNextWeek = endOfThisWeek.add(1, 'day');
  const endOfNextWeek = startOfNextWeek.add(6, 'day');
  if (taskDate.isSameOrBefore(endOfNextWeek, 'day')) {
    return 'nextWeek';
  }

  return 'later';
}

/**
 * The days Upcoming gives a section: every day from tomorrow to Sunday, and the whole of next week when today is a Sunday
 * (weeks run Monday to Sunday here, as in the week strip). `nextWeek` says whether the Next week bucket follows them.
 */
export function upcomingDays(today: Dayjs): { days: string[]; nextWeek: boolean } {
  const start = today.startOf('day');
  // On a Sunday the days run through the next Sunday, so the whole coming week has its sections.
  const last = start.day() === 0 ? start.add(7, 'day') : sundayOf(start);
  return { days: Array.from({ length: last.diff(start, 'day') }, (_, i) => start.add(i + 1, 'day').format('YYYY-MM-DD')), nextWeek: start.day() !== 0 };
}

/** What a day section says: "Tomorrow", then the weekday. */
export function dayGroupLabel(iso: string, today: Dayjs): string {
  const day = dayjs(iso);
  return day.isSame(today.startOf('day').add(1, 'day'), 'day') ? 'Tomorrow' : day.format('dddd');
}

/** `categorizeDateGroup` for Upcoming: a day section up to Sunday, then next week (Monday to Sunday), then later. */
export function categorizeUpcomingGroup(dueDate: string | undefined, today: Dayjs): DateGroupKey {
  if (!dueDate) return 'notPlanned';
  const taskDate = dayjs(dueDate).startOf('day');
  const daysAway = taskDate.diff(today.startOf('day'), 'day');
  if (daysAway < 0) return 'overdue';
  if (daysAway === 0) return 'today';
  const { days, nextWeek } = upcomingDays(today);
  const last = days[days.length - 1] ?? '';
  const iso = taskDate.format('YYYY-MM-DD');
  if (iso <= last) return dayGroupKey(iso);
  if (nextWeek && taskDate.isSameOrBefore(dayjs(last).add(7, 'day'), 'day')) return 'nextWeek';
  return 'later';
}

/**
 * Gets the date range subtitle for a date group.
 * 
 * @param groupKey - The date group key
 * @param today - The reference date (defaults to today)
 * @returns The formatted date range string or null
 */
export function getDateGroupSubtitle(groupKey: DateGroupKey, today: Dayjs, upcoming = false): string | null {
  const todayStart = today.startOf('day');
  const day = dayOfGroupKey(groupKey);
  if (day) return dayjs(day).format('D MMMM');
  if (upcoming && groupKey === 'nextWeek') {
    const last = dayjs(upcomingDays(today).days.at(-1));
    return `${last.add(1, 'day').format('D MMMM')} - ${last.add(7, 'day').format('D MMMM')}`;
  }

  switch (groupKey) {
    case 'overdue':
      return null; // No subtitle for overdue
    case 'today':
      return todayStart.format('D MMMM');
    case 'tomorrow':
      return todayStart.add(1, 'day').format('D MMMM');
    case 'thisWeek': {
      const endOfWeek = sundayOf(todayStart);
      // If tomorrow is the start, show range, otherwise just end date
      const start = todayStart.add(2, 'day');
      if (start.isAfter(endOfWeek)) {
        return endOfWeek.format('D MMMM');
      }
      return `${start.format('D MMMM')} - ${endOfWeek.format('D MMMM')}`;
    }
    case 'nextWeek': {
      const startOfNextWeek = sundayOf(todayStart).add(1, 'day');
      const endOfNextWeek = startOfNextWeek.add(6, 'day');
      return `${startOfNextWeek.format('D MMMM')} - ${endOfNextWeek.format('D MMMM')}`;
    }
    case 'later':
      return null; // No subtitle for later
    case 'notPlanned':
      return null; // No subtitle for not planned
    default:
      return null;
  }
}

/**
 * Maps a date group key to a specific date for drag-and-drop operations.
 * 
 * @param groupKey - The target date group
 * @param today - The reference date (defaults to today)
 * @returns The date string (YYYY-MM-DD) or undefined for notPlanned
 */
export function dateGroupToDate(groupKey: DateGroupKey, today: Dayjs, upcoming = false): string | undefined {
  const todayStart = today.startOf('day');
  const day = dayOfGroupKey(groupKey);
  if (day) return day;
  // In Upcoming the next week starts on the Monday after the last day section.
  if (upcoming && groupKey === 'nextWeek') return dayjs(upcomingDays(today).days.at(-1)).add(1, 'day').format('YYYY-MM-DD');

  switch (groupKey) {
    case 'overdue':
      // Set to yesterday
      return todayStart.subtract(1, 'day').format('YYYY-MM-DD');
    case 'today':
      return todayStart.format('YYYY-MM-DD');
    case 'tomorrow':
      return todayStart.add(1, 'day').format('YYYY-MM-DD');
    case 'thisWeek':
      // Set to the end of this week
      return sundayOf(todayStart).format('YYYY-MM-DD');
    case 'nextWeek':
      // Set to the start of next week
      return sundayOf(todayStart).add(1, 'day').format('YYYY-MM-DD');
    case 'later':
      // Set to 2 weeks from now
      return todayStart.add(14, 'day').format('YYYY-MM-DD');
    case 'notPlanned':
      return undefined;
  }
}
