/**
 * @file views.test.ts
 * @description Tests of the pure parts of the non-grid views: calendar date arithmetic (move, resize, month grids, events per day), the readers of view settings, form show-if rules, footer aggregates and conditional-color palette.
 */
import { describe, expect, it } from 'vitest';
import { aggregateText, aggregatesFor } from '../grid/aggregates';
import { HUE_NAMES } from '@frameer/lib/hues';
import { colorStyle } from '../colors';
import { addView, setViewConfig } from '../docOps';
import { addDays, addMonths, eventsByDay, monthGrid, moveValueTo, rangeOfValue, resizeValueTo, shiftValue, weekDays, weekStart } from './calendarModel';
import { showQuestion } from '@/items/bases/forms';
import { calendarConfig, defaultViewConfig, formConfig, galleryConfig, kanbanConfig } from './viewConfig';
import { readBaseDoc, type BaseRow, type FieldDef } from '@/items/bases/types';

const status: FieldDef = { id: 'f_s', name: 'Status', type: 'status', config: { options: [{ id: 'o1', name: 'To do' }, { id: 'o2', name: 'Done' }] } };
const due: FieldDef = { id: 'f_d', name: 'Due', type: 'date', config: {} };
const qty: FieldDef = { id: 'f_q', name: 'Qty', type: 'number', config: {} };

const row = (id: string, order: string, data: Record<string, unknown>): BaseRow => ({
  id, base: 'b', workspace: 'w', order, parentRow: '', data, calc: {}, hlc: {}, seq: 0, created: '2026-01-01T00:00:00.000Z', updated: '2026-01-01T00:00:00.000Z', createdBy: '', updatedBy: '', deleted: '',
});

const doc = readBaseDoc(
  JSON.stringify({
    primaryField: 'f_n',
    fieldOrder: ['f_n', 'f_s', 'f_d', 'f_q'],
    fields: { f_n: { id: 'f_n', name: 'Name', type: 'text' }, f_s: status, f_d: due, f_q: qty },
    views: { v1: { id: 'v1', name: 'Grid', type: 'grid' } },
    viewOrder: ['v1'],
  }),
);

describe('calendar dates', () => {
  it('does arithmetic in whole days without a time zone', () => {
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-01');
    expect(weekStart('2026-10-18')).toBe('2026-10-12'); // a Sunday belongs to the week starting Monday
    expect(weekDays('2026-10-14')).toHaveLength(7);
  });

  it('builds whole weeks for a month', () => {
    const days = monthGrid('2026-10-15');
    expect(days.length % 7).toBe(0);
    expect(days[0]).toBe('2026-09-28');
    expect(days[days.length - 1]).toBe('2026-11-01');
  });

  it('reads dates and ranges, moves and resizes them, and keeps a time of day', () => {
    expect(rangeOfValue('2026-10-01T09:30')).toEqual({ start: '2026-10-01', end: '2026-10-01' });
    expect(rangeOfValue({ start: '2026-10-01', end: '2026-10-04' })).toEqual({ start: '2026-10-01', end: '2026-10-04' });
    expect(rangeOfValue('')).toBeNull();
    expect(shiftValue('2026-10-01T09:30', 2)).toBe('2026-10-03T09:30');
    expect(moveValueTo({ start: '2026-10-01', end: '2026-10-03' }, '2026-10-10')).toEqual({ start: '2026-10-10', end: '2026-10-12' });
    expect(moveValueTo(null, '2026-10-10')).toBe('2026-10-10');
    expect(resizeValueTo('2026-10-01', '2026-10-05')).toEqual({ start: '2026-10-01', end: '2026-10-05' });
    expect(resizeValueTo({ start: '2026-10-05', end: '2026-10-07' }, '2026-10-01')).toEqual({ start: '2026-10-05', end: '2026-10-05' });
  });

  it('lists events on every day a range covers, clipped to the visible days', () => {
    const rows = [row('a', 'a', { f_d: { start: '2026-10-02', end: '2026-10-04' } }), row('b', 'b', { f_d: '2026-10-03' }), row('c', 'c', {})];
    const events = eventsByDay(rows, [due], ['2026-10-03', '2026-10-04', '2026-10-05']);
    expect(events.get('2026-10-03')?.map((e) => e.row.id)).toEqual(['a', 'b']);
    expect(events.get('2026-10-04')?.map((e) => [e.row.id, e.last])).toEqual([['a', true]]);
    expect(events.get('2026-10-05')).toBeUndefined();
    expect(events.get('2026-10-03')?.[0]?.first).toBe(false); // clipped at the left edge
  });
});

describe('view settings', () => {
  it('picks sensible defaults from the schema for a new view', () => {
    expect(defaultViewConfig(doc, 'kanban')).toEqual({ groupField: 'f_s' });
    expect(defaultViewConfig(doc, 'calendar')).toMatchObject({ dateFields: ['f_d'], mode: 'month' });
    const { doc: next, id } = addView(doc, 'Board', 'kanban');
    const view = next.views[id];
    expect(view?.type).toBe('kanban');
    expect(view && kanbanConfig(next, view).groupField).toBe('f_s');
  });

  it('falls back when a configured field was deleted', () => {
    const { doc: next, id } = addView(doc, 'Cal', 'calendar');
    const gone = { ...next, fields: { ...next.fields, f_d: { ...due, deleted: true } } };
    const view = gone.views[id];
    expect(view && calendarConfig(gone, view).dateFields).toEqual([]);
    const g = setViewConfig(next, id, { coverField: 'nope', size: 'large' });
    const gv = g.views[id];
    expect(gv && galleryConfig(g, gv)).toMatchObject({ coverField: '', size: 'large', fit: 'crop' });
  });

  it('asks every typed field in a new form and skips computed ones', () => {
    const { doc: next, id } = addView(doc, 'Intake', 'form');
    const view = next.views[id];
    expect(view && formConfig(next, view).fields.map((q) => q.id)).toEqual(['f_n', 'f_s', 'f_d', 'f_q']);
  });

  it('shows a conditional question only while its rule holds', () => {
    const q = { id: 'x', showIf: { field: 'f_s', op: 'is' as const, value: 'o1' } };
    expect(showQuestion(q, { f_s: 'o1' })).toBe(true);
    expect(showQuestion(q, { f_s: 'o2' })).toBe(false);
    expect(showQuestion({ id: 'x', showIf: { field: 'f_s', op: 'filled' as const } }, {})).toBe(false);
    expect(showQuestion({ id: 'x', showIf: { field: 'f_s', op: 'empty' as const } }, {})).toBe(true);
    expect(showQuestion({ id: 'x' }, {})).toBe(true);
  });
});

describe('footer aggregates and colors', () => {
  const rows = [row('a', 'a', { f_q: 10, f_s: 'o1' }), row('b', 'b', { f_q: 5 }), row('c', 'c', {})];

  it('offers numeric aggregates only for numbers and date ones for dates', () => {
    expect(aggregatesFor(qty)).toContain('sum');
    expect(aggregatesFor(status)).not.toContain('sum');
    expect(aggregatesFor(due)).toContain('earliest');
  });

  it('reads results with the label and the right unit', () => {
    expect(aggregateText(rows, qty, 'sum')).toBe('Sum 15');
    expect(aggregateText(rows, qty, 'percentFilled')).toBe('Percent filled 67%');
    expect(aggregateText(rows, status, 'empty')).toBe('Empty 2');
    expect(aggregateText(rows, due, 'earliest')).toBe('Earliest –');
    expect(aggregateText(rows, qty, 'none')).toBe('');
    expect(aggregateText(rows, qty, undefined)).toBe('');
  });

  it('uses the hue tokens, never hex values', () => {
    for (const name of HUE_NAMES) expect(JSON.stringify(colorStyle(name))).toMatch(/var\(--hue-[a-z]+-fill\)/);
    expect(JSON.stringify(colorStyle('amber'))).toContain('--hue-yellow-fill');
    expect(colorStyle('chartreuse')).toBeUndefined();
  });
});
