/**
 * @file repeatLabel.ts
 * @description The short label of a repeat for a row ("Daily", "Weekdays", "Every 2 weeks") and the list of a task's tags for its row.
 * Based on planneer@a73f6b2:frontend/src/lib/recurrenceUtils.ts (describeRecurrence)
 *
 * `describeRecurrence` spells out the weekdays and the end; a row has room for one word.
 * Used by: the task rows and cards.
 */
import { describeRecurrence } from '@/lib/recurrenceUtils';
import { parseTags } from '@/lib/tagUtils';
import type { RecurrencePattern } from '../types';

const WEEKDAYS = [1, 2, 3, 4, 5];

export function repeatLabel(pattern: RecurrencePattern): string {
  const days = pattern.weekDays ?? [];
  if (pattern.type === 'weekly' && pattern.interval === 1 && days.length === WEEKDAYS.length && WEEKDAYS.every((d) => days.includes(d))) return 'Weekdays';
  // The row shows the cadence only; the end condition is in the details.
  return describeRecurrence({ ...pattern, endType: 'never' });
}

/** The first `max` tags of a task and how many more there are. */
export function visibleTags(tag: string | undefined, max: number): { shown: string[]; more: number } {
  // The same tag twice (or in another case) is one tag on a row.
  const seen = new Set<string>();
  const tags = parseTags(tag).filter((t) => {
    const key = t.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { shown: tags.slice(0, max), more: Math.max(0, tags.length - max) };
}
