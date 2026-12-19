/**
 * @file calendarTime.test.ts
 * @description Tests of the calendar's hour grid model: reading timed cells as minute spans, placing them on the days shown (clipped at midnight, overlaps side by side), snapping, and the values a move or a resize writes (keeping lengths, zone suffixes and dates alone).
 */
import { describe, expect, it } from 'vitest';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { eventsByDay } from './calendarModel';
import { inHourGrid, minuteOf, minuteOfDay, moveTimedTo, packColumns, resizeTimedTo, snapMinutes, stampOf, timedByDay, timedSpanOf } from './timeGridModel';

const when: FieldDef = { id: 'f_t', name: 'When', type: 'date', config: { time: true } };
const due: FieldDef = { id: 'f_d', name: 'Due', type: 'date', config: {} };

const row = (id: string, data: Record<string, unknown>): BaseRow => ({
  id, base: 'b', workspace: 'w', order: id, parentRow: '', data, calc: {}, hlc: {}, seq: 0, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '',
});

const at = (day: string, hh: number, mm = 0) => minuteOfDay(day) + hh * 60 + mm;

describe('timed spans', () => {
  it('reads a time of day, and not a date alone', () => {
    expect(minuteOf('2026-03-02T09:30')).toBe(at('2026-03-02', 9, 30));
    expect(minuteOf('2026-03-02T09:30:15Z')).toBe(at('2026-03-02', 9, 30));
    expect(minuteOf('2026-03-02')).toBeNull();
    expect(minuteOf('2026-03-02T25:00')).toBeNull();
    expect(minuteOf(null)).toBeNull();
  });

  it('gives a start alone an hour, and an end that is a date alone the rest of that day', () => {
    expect(timedSpanOf('2026-03-02T09:00')).toEqual({ start: at('2026-03-02', 9), end: at('2026-03-02', 10), hasEnd: false });
    expect(timedSpanOf({ start: '2026-03-02T09:00', end: '2026-03-02T09:45' })?.end).toBe(at('2026-03-02', 9, 45));
    expect(timedSpanOf({ start: '2026-03-02T09:00', end: '2026-03-03' })?.end).toBe(at('2026-03-04', 0));
    expect(timedSpanOf({ start: '2026-03-02T09:00', end: '2026-03-02T08:00' })?.end).toBe(at('2026-03-02', 9, 15));
    expect(timedSpanOf('2026-03-02')).toBeNull();
  });

  it('draws spans shorter than a day in the hour grid, and dates or longer spans in the all-day strip', () => {
    expect(inHourGrid('2026-03-02T09:00')).toBe(true);
    expect(inHourGrid({ start: '2026-03-02T22:00', end: '2026-03-03T02:00' })).toBe(true);
    expect(inHourGrid({ start: '2026-03-02T09:00', end: '2026-03-04T09:00' })).toBe(false);
    expect(inHourGrid('2026-03-02')).toBe(false);
  });

  it('snaps to quarter hours', () => {
    expect(snapMinutes(7)).toBe(0);
    expect(snapMinutes(8)).toBe(15);
    expect(snapMinutes(9 * 60 + 52)).toBe(9 * 60 + 45);
  });

  it('writes a minute with the zone of the original and without seconds', () => {
    expect(stampOf(at('2026-03-02', 14, 15))).toBe('2026-03-02T14:15');
    expect(stampOf(at('2026-03-02', 14, 15), '2026-01-01T08:00:30Z')).toBe('2026-03-02T14:15Z');
    expect(stampOf(at('2026-03-02', 14, 15), '2026-01-01T08:00+02:00')).toBe('2026-03-02T14:15+02:00');
  });
});

describe('placing timed events', () => {
  const days = ['2026-03-02', '2026-03-03'];

  it('places an event by start and end, and splits one across midnight over both days', () => {
    const rows = [row('a', { f_t: { start: '2026-03-02T09:00', end: '2026-03-02T10:30' } }), row('b', { f_t: { start: '2026-03-02T23:00', end: '2026-03-03T01:00' } })];
    const placed = timedByDay(rows, [when], days);
    const first = placed.get('2026-03-02') ?? [];
    expect(first.map((e) => [e.row.id, e.top, e.bottom, e.first, e.last])).toEqual([
      ['a', 540, 630, true, true],
      ['b', 1380, 1440, true, false],
    ]);
    expect((placed.get('2026-03-03') ?? []).map((e) => [e.row.id, e.top, e.bottom, e.first, e.last])).toEqual([['b', 0, 60, false, true]]);
  });

  it('leaves out dates alone, long spans and days not shown, and an event ending at midnight stays on its day', () => {
    const rows = [row('a', { f_t: '2026-03-02' }), row('b', { f_t: { start: '2026-03-01T09:00', end: '2026-03-04T09:00' } }), row('c', { f_t: '2026-03-09T09:00' }), row('d', { f_t: { start: '2026-03-02T23:00', end: '2026-03-03T00:00' } })];
    const placed = timedByDay(rows, [when], days);
    expect((placed.get('2026-03-02') ?? []).map((e) => e.row.id)).toEqual(['d']);
    expect(placed.get('2026-03-03')).toEqual([]);
  });

  it('keeps each layer apart', () => {
    const rows = [row('a', { f_t: '2026-03-02T09:00', f_d: '2026-03-02T15:00' })];
    const placed = timedByDay(rows, [when, due], days);
    expect((placed.get('2026-03-02') ?? []).map((e) => [e.layer, e.top])).toEqual([
      [0, 540],
      [1, 900],
    ]);
  });

  it('lays overlapping events side by side and gives each cluster its own column count', () => {
    const e = (top: number, bottom: number) => ({ top, bottom, col: 0, cols: 1 });
    const packed = packColumns([e(60, 120), e(0, 90), e(90, 150), e(200, 260)]);
    expect(packed.map((x) => [x.top, x.col, x.cols])).toEqual([
      [0, 0, 2],
      [60, 1, 2],
      [90, 0, 2],
      [200, 0, 1],
    ]);
  });

  it('leaves the hour grid cells out of the all-day strip when asked', () => {
    const rows = [row('a', { f_t: '2026-03-02T09:00' }), row('b', { f_t: '2026-03-02' })];
    expect((eventsByDay(rows, [when], days, inHourGrid).get('2026-03-02') ?? []).map((e) => e.row.id)).toEqual(['b']);
    expect((eventsByDay(rows, [when], days).get('2026-03-02') ?? []).map((e) => e.row.id)).toEqual(['a', 'b']);
  });
});

describe('moving and resizing by time', () => {
  it('moves a start alone, and a range keeping its length, across days too', () => {
    expect(moveTimedTo('2026-03-02T09:00', at('2026-03-03', 14, 15))).toBe('2026-03-03T14:15');
    expect(moveTimedTo({ start: '2026-03-02T09:00', end: '2026-03-02T10:30' }, at('2026-03-02', 23, 0))).toEqual({ start: '2026-03-02T23:00', end: '2026-03-03T00:30' });
  });

  it('keeps the zone suffix and an end that is a date alone', () => {
    expect(moveTimedTo({ start: '2026-03-02T09:00Z', end: '2026-03-02T10:00Z' }, at('2026-03-02', 11))).toEqual({ start: '2026-03-02T11:00Z', end: '2026-03-02T12:00Z' });
    expect(moveTimedTo({ start: '2026-03-02T09:00', end: '2026-03-03' }, at('2026-03-05', 9))).toEqual({ start: '2026-03-05T09:00', end: '2026-03-06' });
  });

  it('gives a date alone or an empty cell the time it was dropped at, and moves a range of dates by days', () => {
    expect(moveTimedTo('2026-03-02', at('2026-03-04', 8, 30))).toBe('2026-03-04T08:30');
    expect(moveTimedTo(null, at('2026-03-04', 8, 30))).toBe('2026-03-04T08:30');
    expect(moveTimedTo({ start: '2026-03-02', end: '2026-03-03' }, at('2026-03-04', 8, 30))).toEqual({ start: '2026-03-04', end: '2026-03-05' });
  });

  it('resizes the end, turning a single time into a range, never before a quarter hour after the start', () => {
    expect(resizeTimedTo('2026-03-02T09:00', at('2026-03-02', 11, 45))).toEqual({ start: '2026-03-02T09:00', end: '2026-03-02T11:45' });
    expect(resizeTimedTo({ start: '2026-03-02T09:00', end: '2026-03-02T10:00' }, at('2026-03-02', 8))).toEqual({ start: '2026-03-02T09:00', end: '2026-03-02T09:15' });
    expect(resizeTimedTo({ start: '2026-03-02T22:00Z', end: '2026-03-02T23:00Z' }, at('2026-03-03', 1))).toEqual({ start: '2026-03-02T22:00Z', end: '2026-03-03T01:00Z' });
    expect(resizeTimedTo('2026-03-02', at('2026-03-02', 11))).toBe('2026-03-02');
  });
});
