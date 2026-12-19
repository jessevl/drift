/**
 * @file dueLabel.ts
 * @description The words for a due date: "Today", "Tomorrow", a weekday within the coming week, else "Oct 9".
 * Ported from planneer@a73f6b2:frontend/src/components/ui/DateBadge.tsx
 *
 * Used by: the date badge, the board card, the due property, the palette's task results.
 */
import dayjs from 'dayjs';

/** The label for a due date, relative to `today` (a date, for tests). */
export function dueLabel(date: string, today: dayjs.Dayjs = dayjs()): string {
  const diff = dayjs(date).startOf('day').diff(today.startOf('day'), 'day');
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff > 1 && diff <= 6) return dayjs(date).format('ddd');
  return dayjs(date).format('MMM D');
}

/** The same words inside a sentence ("due today", "due Tue"): the relative words in lower case. */
export function dueLabelInline(date: string, today: dayjs.Dayjs = dayjs()): string {
  const label = dueLabel(date, today);
  return label === 'Today' || label === 'Tomorrow' ? label.toLowerCase() : label;
}
