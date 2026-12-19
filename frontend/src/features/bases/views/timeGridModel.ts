/**
 * @file timeGridModel.ts
 * @description The pure part of the calendar's hour grid (week and day layouts): reading a date cell with a time of day as a span of minutes, placing the spans on the days shown (clipped at midnight, overlapping ones side by side), and the values a move or a resize by quarter hours writes. Times are wall-clock text as stored (`YYYY-MM-DDTHH:MM`, a zone suffix kept as it is), read as minutes since the epoch in UTC, so a time never shifts with the viewer's zone.
 * Used by: the calendar view, its hour grid and their tests.
 */
import { cellOf } from '@/items/bases/evaluate';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { moveValueTo } from './calendarModel';

export const DAY_MINUTES = 1440;
/** Moves, resizes and new events snap to quarter hours. */
export const SNAP_MINUTES = 15;
/** How long an event with a start time and no end lasts on screen. */
const DEFAULT_MINUTES = 60;

const MINUTE_MS = 60_000;
const TIMED = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/;
const DATE = /^\d{4}-\d{2}-\d{2}/;
const ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(.*)$/;

/** A drag in progress: which row and layer, a move or a resize, and for a move the minutes between the event's start and the pointer. */
export interface CalendarDrag {
  rowId: string;
  kind: 'move' | 'resize';
  layer: number;
  grab: number;
}

/** A row on one day of the all-day strip (or the month grid): first and last say whether its range starts and ends on that day. */
export interface DayEvent {
  row: BaseRow;
  layer: number;
  first: boolean;
  last: boolean;
}

/** A row in one day column of the hour grid: minutes from that day's midnight, and its place among the events it overlaps. */
export interface TimedEvent extends DayEvent {
  top: number;
  bottom: number;
  /** The column it takes among overlapping events, and how many columns they need. */
  col: number;
  cols: number;
}

interface TimedSpan {
  /** Minutes since the epoch. */
  start: number;
  end: number;
  /** Whether the cell has an end; without one the span lasts DEFAULT_MINUTES. */
  hasEnd: boolean;
}

/** The first minute of a day. */
export const minuteOfDay = (day: string): number => Date.parse(`${day}T00:00:00Z`) / MINUTE_MS;

/** The minute a timed ISO string stands for, or null for a date alone or text that is not a time. */
export function minuteOf(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const m = TIMED.exec(raw);
  if (!m) return null;
  const hours = Number(m[2]);
  const minutes = Number(m[3]);
  if (hours > 23 || minutes > 59) return null;
  return minuteOfDay(m[1] ?? '') + hours * 60 + minutes;
}

/** The day (`YYYY-MM-DD`) a minute falls on. */
const dayOfMinute = (minute: number): string => new Date(minute * MINUTE_MS).toISOString().slice(0, 10);

/** A minute as stored text, `YYYY-MM-DDTHH:MM`, with the zone suffix of `like` (seconds are dropped: times move by quarter hours). */
export function stampOf(minute: number, like = ''): string {
  return new Date(minute * MINUTE_MS).toISOString().slice(0, 16) + (ZONE.exec(like)?.[1] ?? '');
}

/** The nearest quarter hour. */
export const snapMinutes = (minutes: number): number => Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES;

const partsOf = (value: unknown): { start: unknown; end: unknown } =>
  typeof value === 'object' && value !== null ? { start: (value as { start?: unknown }).start, end: (value as { end?: unknown }).end } : { start: value, end: undefined };

/** Whether a date cell holds a time of day. */
export const isTimedValue = (value: unknown): boolean => minuteOf(partsOf(value).start) !== null;

/** The span of a cell with a time of day; null for an empty cell or a date alone. An end that is a date alone runs to the end of that day. */
export function timedSpanOf(value: unknown): TimedSpan | null {
  const { start: startRaw, end: endRaw } = partsOf(value);
  const start = minuteOf(startRaw);
  if (start === null) return null;
  let end = minuteOf(endRaw);
  if (end === null && typeof endRaw === 'string' && DATE.test(endRaw)) end = minuteOfDay(endRaw.slice(0, 10)) + DAY_MINUTES;
  const hasEnd = end !== null;
  if (end === null || end <= start) end = start + (hasEnd ? SNAP_MINUTES : DEFAULT_MINUTES);
  return { start, end, hasEnd };
}

/** Whether a cell is drawn in the hour grid: it has a time and lasts less than a day. Longer ones and dates alone go in the all-day strip. */
export function inHourGrid(value: unknown): boolean {
  const span = timedSpanOf(value);
  return span !== null && span.end - span.start < DAY_MINUTES;
}

/** Lays overlapping events side by side: each takes the first free column, and every event of a cluster of overlaps learns how many columns the cluster needs. Sorts in place by start. */
export function packColumns<T extends { top: number; bottom: number; col: number; cols: number }>(events: T[]): T[] {
  events.sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  let cluster: T[] = [];
  let ends: number[] = [];
  let clusterEnd = -Infinity;
  const close = () => {
    for (const e of cluster) e.cols = ends.length;
    cluster = [];
    ends = [];
  };
  for (const e of events) {
    if (e.top >= clusterEnd) close();
    let col = ends.findIndex((end) => end <= e.top);
    if (col === -1) {
      col = ends.length;
      ends.push(e.bottom);
    } else ends[col] = e.bottom;
    e.col = col;
    cluster.push(e);
    clusterEnd = Math.max(clusterEnd, e.bottom);
  }
  close();
  return events;
}

/** The timed events of each day shown, per layer, clipped to the day (an event across midnight shows on both days), packed into columns. */
export function timedByDay(rows: BaseRow[], layers: FieldDef[], days: string[]): Map<string, TimedEvent[]> {
  const out = new Map<string, TimedEvent[]>(days.map((d) => [d, []]));
  if (days.length === 0) return out;
  const from = minuteOfDay(days[0] ?? '');
  const to = minuteOfDay(days[days.length - 1] ?? '') + DAY_MINUTES;
  for (const row of rows) {
    layers.forEach((field, layer) => {
      const span = timedSpanOf(cellOf(row, field));
      if (!span || span.end - span.start >= DAY_MINUTES || span.end <= from || span.start >= to) return;
      for (const day of days) {
        const midnight = minuteOfDay(day);
        const top = Math.max(span.start, midnight) - midnight;
        const bottom = Math.min(span.end, midnight + DAY_MINUTES) - midnight;
        if (bottom <= top) continue;
        out.get(day)?.push({ row, layer, top, bottom, first: span.start >= midnight, last: span.end <= midnight + DAY_MINUTES, col: 0, cols: 1 });
      }
    });
  }
  for (const list of out.values()) packColumns(list);
  return out;
}

/**
 * The value after moving a cell so it starts at `minute`, keeping its length. A date alone (or an empty cell) becomes
 * that time; a range of dates alone keeps its days and moves to the day of `minute`.
 */
export function moveTimedTo(value: unknown, minute: number): unknown {
  const { start: startRaw, end: endRaw } = partsOf(value);
  const like = typeof startRaw === 'string' ? startRaw : '';
  const span = timedSpanOf(value);
  if (!span) {
    if (typeof endRaw === 'string' && DATE.test(endRaw)) return moveValueTo(value, dayOfMinute(minute));
    return stampOf(minute, like);
  }
  const start = stampOf(minute, like);
  if (!span.hasEnd || typeof endRaw !== 'string') return start;
  const end = minute + span.end - span.start;
  // An end that is a date alone stays a date: the day the moved span ends on.
  return { start, end: minuteOf(endRaw) !== null ? stampOf(end, endRaw) : dayOfMinute(end - 1) };
}

/** The value with its end set to `minute` (at least a quarter hour after the start); a single time becomes a range. A cell without a time is returned as is. */
export function resizeTimedTo(value: unknown, minute: number): unknown {
  const { start: startRaw, end: endRaw } = partsOf(value);
  const span = timedSpanOf(value);
  if (!span || typeof startRaw !== 'string') return value;
  const end = Math.max(minute, span.start + SNAP_MINUTES);
  return { start: startRaw, end: stampOf(end, typeof endRaw === 'string' && minuteOf(endRaw) !== null ? endRaw : startRaw) };
}

/** The wall-clock text of minutes since midnight, as the viewer's locale writes times ("9:30 AM", "09:30"). */
export function clockText(minutes: number, locale?: string): string {
  const d = new Date(Date.UTC(2000, 0, 1, Math.floor(minutes / 60) % 24, minutes % 60));
  return d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
}
