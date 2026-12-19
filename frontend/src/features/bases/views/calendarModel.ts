/**
 * @file calendarModel.ts
 * @description The pure part of the calendar and the timeline: reading a date cell as a day range, moving and resizing one (keeping a time of day, turning a single date into a range when it is stretched), the days of a month grid, a week or a day, and which rows fall on which day. Days are `YYYY-MM-DD` strings and all arithmetic is in UTC, so a day never shifts with the viewer's time zone.
 * Used by: the calendar view, the timeline view and their tests.
 */
import { cellOf } from '@/items/bases/evaluate';
import type { BaseRow, FieldDef } from '@/items/bases/types';

export interface DayRange {
  start: string;
  end: string;
}

const DAY_MS = 86_400_000;
const ISO = /^\d{4}-\d{2}-\d{2}/;

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

/** Monday of the week of a day. */
export function weekStart(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 is Sunday
  return addDays(day, -((dow + 6) % 7));
}

/** The first day of a month as `YYYY-MM-01`. */
export const monthStart = (day: string): string => `${day.slice(0, 7)}-01`;

export function addMonths(day: string, n: number): string {
  const d = new Date(`${monthStart(day)}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** The days a month grid shows: whole weeks (Monday first) from the week of the 1st to the week of the last day. */
export function monthGrid(day: string): string[] {
  const first = weekStart(monthStart(day));
  const next = addMonths(day, 1);
  const last = addDays(next, -1);
  const end = addDays(weekStart(last), 6);
  return Array.from({ length: diffDays(first, end) + 1 }, (_, i) => addDays(first, i));
}

export function weekDays(day: string): string[] {
  const first = weekStart(day);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

/** A date cell (a date string or a `{start, end}` range) as the days it covers; null for an empty or unreadable cell. */
export function rangeOfValue(value: unknown): DayRange | null {
  if (typeof value === 'string' && ISO.test(value)) return { start: value.slice(0, 10), end: value.slice(0, 10) };
  if (typeof value === 'object' && value !== null) {
    const { start, end } = value as { start?: unknown; end?: unknown };
    if (typeof start === 'string' && ISO.test(start)) {
      const s = start.slice(0, 10);
      const e = typeof end === 'string' && ISO.test(end) ? end.slice(0, 10) : s;
      return e < s ? { start: s, end: s } : { start: s, end: e };
    }
  }
  return null;
}

/** The days a row covers in a date field. */
export function rangeOfRow(row: BaseRow, field: FieldDef): DayRange | null {
  return rangeOfValue(cellOf(row, field));
}

const withDay = (raw: string, day: string): string => day + raw.slice(10);

/** The value after moving the cell by whole days; a time of day is kept. */
export function shiftValue(value: unknown, days: number): unknown {
  if (days === 0) return value;
  if (typeof value === 'string' && ISO.test(value)) return withDay(value, addDays(value.slice(0, 10), days));
  if (typeof value === 'object' && value !== null) {
    const { start, end } = value as { start?: string; end?: string };
    if (typeof start === 'string' && ISO.test(start)) {
      return { start: withDay(start, addDays(start.slice(0, 10), days)), ...(typeof end === 'string' && ISO.test(end) ? { end: withDay(end, addDays(end.slice(0, 10), days)) } : {}) };
    }
  }
  return value;
}

/** The value after moving the first day of the cell to `day`, keeping its length. */
export function moveValueTo(value: unknown, day: string): unknown {
  const range = rangeOfValue(value);
  return range ? shiftValue(value, diffDays(range.start, day)) : day;
}

/** The value with its last day set to `day` (at least the first day); a single date becomes a range. */
export function resizeValueTo(value: unknown, day: string): unknown {
  const range = rangeOfValue(value);
  if (!range) return day;
  const end = day < range.start ? range.start : day;
  const startRaw = typeof value === 'string' ? value : ((value as { start: string }).start);
  const endRaw = typeof value === 'object' && value !== null && typeof (value as { end?: unknown }).end === 'string' ? (value as { end: string }).end : '';
  return { start: startRaw, end: withDay(endRaw || startRaw, end) };
}

/** The rows on each day of `days` for the layers, each row once per layer per day it covers. `skip` leaves out cells drawn elsewhere (the hour grid's timed events). */
export function eventsByDay(rows: BaseRow[], layers: FieldDef[], days: string[], skip?: (value: unknown) => boolean): Map<string, { row: BaseRow; layer: number; first: boolean; last: boolean }[]> {
  const out = new Map<string, { row: BaseRow; layer: number; first: boolean; last: boolean }[]>();
  if (days.length === 0) return out;
  const from = days[0] ?? '';
  const to = days[days.length - 1] ?? '';
  for (const row of rows) {
    layers.forEach((field, layer) => {
      const value = cellOf(row, field);
      if (skip?.(value)) return;
      const range = rangeOfValue(value);
      if (!range || range.end < from || range.start > to) return;
      const clipStart = range.start < from ? from : range.start;
      const clipEnd = range.end > to ? to : range.end;
      for (let d = clipStart; d <= clipEnd; d = addDays(d, 1)) {
        const list = out.get(d) ?? [];
        list.push({ row, layer, first: d === range.start, last: d === range.end });
        out.set(d, list);
      }
    });
  }
  return out;
}
