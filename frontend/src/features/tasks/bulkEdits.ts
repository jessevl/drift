/**
 * @file bulkEdits.ts
 * @description The pure parts of the bulk pickers: the day a quick choice means, the message of a bulk toast, and the tag lists of a selection after a tag is switched on or off.
 * Used by: BulkTaskPicker, the task menu, the task keys.
 */
import dayjs from 'dayjs';
import { parseTags } from '@/lib/tagUtils';

export type QuickDay = 'today' | 'tomorrow' | 'weekend' | 'nextWeek';

/** The ISO day of a quick choice: the coming Saturday for the weekend, the coming Monday for next week. */
export function quickDay(kind: QuickDay, now: dayjs.Dayjs = dayjs()): string {
  const day = now.startOf('day');
  const offset = { today: 0, tomorrow: 1, weekend: (6 - day.day() + 7) % 7 || 7, nextWeek: (8 - day.day()) % 7 || 7 }[kind];
  return day.add(offset, 'day').format('YYYY-MM-DD');
}

export function taskCount(n: number): string {
  return n === 1 ? '1 task' : `${n} tasks`;
}

/** "Due today", "Due Tue 15 Dec": what a bulk date change says in its toast. */
export function dueMessage(ids: readonly string[], iso: string, now: dayjs.Dayjs = dayjs()): string {
  const day = dayjs(iso);
  const when = day.isSame(now, 'day') ? 'today' : day.isSame(now.add(1, 'day'), 'day') ? 'tomorrow' : day.format('ddd D MMM');
  return `${ids.length === 1 ? 'Task' : taskCount(ids.length)} due ${when}`;
}

/** The tag string a task gets when `tag` is switched on or off. */
export function withTag(current: string | undefined, tag: string, on: boolean): string | undefined {
  const tags = parseTags(current).filter((t) => t !== tag);
  if (on) tags.push(tag);
  return tags.length > 0 ? tags.join(', ') : undefined;
}
