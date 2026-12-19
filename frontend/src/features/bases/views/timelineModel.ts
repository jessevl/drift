/**
 * @file timelineModel.ts
 * @description The pure part of the timeline: the day range a row covers from its start and end fields, summary bars for rows with children, the visible span and the scale for a zoom level, header ticks, and the cell values a drag of a bar writes (move the whole bar, or move one edge).
 * Used by: the timeline view and its tests.
 */
import { cellOf } from '@/items/bases/evaluate';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { addDays, addMonths, diffDays, monthStart, rangeOfRow, rangeOfValue, resizeValueTo, shiftValue, weekStart, type DayRange } from './calendarModel';
import type { TimelineConfig } from './viewConfig';

export type Zoom = TimelineConfig['zoom'];

/** Pixels per day at each zoom level. */
export const PX_PER_DAY: Record<Zoom, number> = { day: 36, week: 14, month: 5, quarter: 1.8 };

/** The days a row's bar covers: from the start field, to the end field when there is one (never before the start). */
export function barOf(row: BaseRow, start: FieldDef | undefined, end: FieldDef | undefined): DayRange | null {
  if (!start) return null;
  const s = rangeOfRow(row, start);
  if (!s) return null;
  const e = end && end.id !== start.id ? rangeOfRow(row, end) : null;
  const last = e ? e.end : s.end;
  return { start: s.start, end: last < s.start ? s.start : last };
}

/** A summary bar over the bars of a row's children (the earliest start to the latest end), or null when none has dates. */
export function summaryOf(bars: (DayRange | null)[]): DayRange | null {
  const real = bars.filter((b): b is DayRange => b !== null);
  if (real.length === 0) return null;
  return { start: real.reduce((m, b) => (b.start < m ? b.start : m), (real[0] as DayRange).start), end: real.reduce((m, b) => (b.end > m ? b.end : m), (real[0] as DayRange).end) };
}

/** The first and last day to draw: every bar with a margin, or a window around `today` when nothing is scheduled. */
export function spanOf(bars: DayRange[], today: string, zoom: Zoom): DayRange {
  const margin = zoom === 'day' ? 7 : zoom === 'week' ? 14 : zoom === 'month' ? 45 : 120;
  if (bars.length === 0) return { start: addDays(today, -margin), end: addDays(today, margin * 2) };
  const first = bars.reduce((m, b) => (b.start < m ? b.start : m), (bars[0] as DayRange).start);
  const last = bars.reduce((m, b) => (b.end > m ? b.end : m), (bars[0] as DayRange).end);
  const start = first < today ? first : today;
  const end = last > today ? last : today;
  return { start: addDays(start, -margin), end: addDays(end, margin) };
}

export interface Tick {
  day: string;
  label: string;
  /** Major ticks (a month or a year start) are drawn stronger. */
  major: boolean;
}

/** Header ticks for the span: days, week starts, month starts or quarter starts by zoom. */
export function ticksOf(span: DayRange, zoom: Zoom): Tick[] {
  const out: Tick[] = [];
  const total = diffDays(span.start, span.end) + 1;
  const monthName = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
  if (zoom === 'day') {
    for (let i = 0; i < total; i++) {
      const d = addDays(span.start, i);
      out.push({ day: d, label: d.slice(8) === '01' ? monthName(d) : String(Number(d.slice(8))), major: d.slice(8) === '01' });
    }
  } else if (zoom === 'week') {
    for (let d = weekStart(span.start); d <= span.end; d = addDays(d, 7)) out.push({ day: d, label: `${Number(d.slice(8))} ${new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' })}`, major: Number(d.slice(8)) <= 7 });
  } else {
    const step = zoom === 'month' ? 1 : 3;
    let d = monthStart(span.start);
    if (zoom === 'quarter') d = `${d.slice(0, 5)}${String(Math.floor((Number(d.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;
    for (; d <= span.end; d = addMonths(d, step)) out.push({ day: d, label: zoom === 'month' ? monthName(d) : `Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1} ${d.slice(0, 4)}`, major: d.slice(5, 7) === '01' });
  }
  return out;
}

export type DragKind = 'move' | 'start' | 'end';

export interface DragWrite {
  field: FieldDef;
  value: unknown;
}

/**
 * The cell values a drag by `days` writes. With separate start and end fields a move shifts both and an edge shifts
 * one; with a single range field a move shifts the range and the end edge stretches it (a single date becomes a range).
 */
export function dragWrites(row: BaseRow, start: FieldDef, end: FieldDef | undefined, kind: DragKind, days: number): DragWrite[] {
  if (days === 0) return [];
  const separate = end !== undefined && end.id !== start.id;
  const sv = cellOf(row, start);
  if (!separate) {
    if (kind === 'move') return [{ field: start, value: shiftValue(sv, days) }];
    const range = rangeOfValue(sv);
    if (!range) return [];
    if (kind === 'end') return [{ field: start, value: resizeValueTo(sv, addDays(range.end, days)) }];
    // Dragging the start edge of a range: the start moves, the end stays.
    const newStart = addDays(range.start, days);
    if (newStart > range.end) return [];
    const startRaw = typeof sv === 'string' ? sv : ((sv as { start: string }).start);
    const endRaw = typeof sv === 'object' && sv !== null && typeof (sv as { end?: unknown }).end === 'string' ? (sv as { end: string }).end : range.end;
    return [{ field: start, value: { start: newStart + startRaw.slice(10), end: endRaw } }];
  }
  const ev = cellOf(row, end);
  const out: DragWrite[] = [];
  if (kind === 'move' || kind === 'start') {
    const range = rangeOfValue(sv);
    if (range && (kind === 'move' || addDays(range.start, days) <= (rangeOfValue(ev)?.end ?? range.end))) out.push({ field: start, value: shiftValue(sv, days) });
  }
  if (kind === 'move' || kind === 'end') {
    const er = rangeOfValue(ev);
    const sr = rangeOfValue(sv);
    if (er && (kind === 'move' || (sr && addDays(er.end, days) >= sr.start))) out.push({ field: end, value: shiftValue(ev, days) });
    else if (!er && sr && kind === 'end') out.push({ field: end, value: addDays(sr.end, days) });
  }
  return out;
}
