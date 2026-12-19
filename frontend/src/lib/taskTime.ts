/**
 * @file taskTime.ts
 * @description Time of day and length helpers for tasks: minutes after midnight to "10:00" and back, "1h 30m" lengths, snapping to 15 minutes, and reading a quick-add word ("10am", "17:45", "90m") as a time or a length. Pure, so the rules are tested.
 *
  * A task's `dueTime` is minutes after midnight on its `dueDate` (0 to 1439); `durationMinutes` is its planned length.
 * Times are written in 24 hours, as the agenda's gutter is.
 * Used by: the quick-add parser and chips, the agenda, the task properties, the board cards, the focus screen.
 */

export const DAY_MINUTES = 24 * 60;
/** The agenda snaps drops and resizes to this many minutes. */
export const SNAP_MINUTES = 15;
/** The length the agenda draws for a timed task that has none. */
export const DEFAULT_DURATION = 30;

const pad = (n: number): string => String(n).padStart(2, '0');

/** `600` to `"10:00"`. */
export function formatMinutes(minutes: number): string {
  const m = Math.max(0, Math.min(DAY_MINUTES, Math.round(minutes)));
  return `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
}

/** `90` to `"1h 30m"`, `30` to `"30m"`, `120` to `"2h"`. */
export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h === 0) return `${rest}m`;
  return rest === 0 ? `${h}h` : `${h}h ${rest}m`;
}

/** The nearest multiple of `step` minutes. */
export function snapMinutes(minutes: number, step: number = SNAP_MINUTES): number {
  return Math.round(minutes / step) * step;
}

const TIME_WORD = /^@?(\d{1,2})(?::(\d{2}))?(am|pm)?$/i;

/** Reads "10:00", "17:45", "10am", "9:30pm" (with or without a leading "@") as minutes after midnight, or null. A bare number is not a time. */
export function parseTimeWord(word: string): number | null {
  const match = TIME_WORD.exec(word.trim());
  if (!match) return null;
  const [, hourText = '', minuteText, meridiem] = match;
  if (minuteText === undefined && meridiem === undefined) return null;
  let hour = Number(hourText);
  const minute = minuteText === undefined ? 0 : Number(minuteText);
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (meridiem.toLowerCase() === 'pm' ? 12 : 0);
  } else if (hour > 23) {
    return null;
  }
  return hour * 60 + minute;
}

const DURATION_WORD = /^(?:(\d{1,2})h(?:r|rs)?)?(?:(\d{1,4})(?:m|min|mins))?$/i;

/** Reads "30m", "45min", "1h", "1h30m" as a length in minutes (1 to 1440, the longest the server accepts), or null. */
export function parseDurationWord(word: string): number | null {
  const match = DURATION_WORD.exec(word.trim());
  if (!match || word.trim() === '') return null;
  const total = Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
  return total >= 1 && total <= DAY_MINUTES ? total : null;
}
