/**
 * @file colorScales.test.ts
 * @description Color scales and data bars: the column's spread, a two- and three-point scale as hue mixes, bar widths from zero, and only the scale and bar rules of a number field color cells.
 */
import { describe, expect, it } from 'vitest';
import { newViewDef, type BaseDoc, type BaseRow, type FieldDef } from '@/items/bases/types';
import { barShare, cellScales, scaleColor, scaleStats } from './colorScales';

const qty: FieldDef = { id: 'f_qty', name: 'Qty', type: 'number', config: {} };
const doc = { version: 1, primaryField: 'f_qty', fields: { f_qty: qty }, fieldOrder: ['f_qty'], views: {}, viewOrder: [], autoSeq: 1 } as BaseDoc;
const row = (i: number, v: unknown): BaseRow => ({ id: `r${i}`, base: 'b', workspace: 'w', order: `${i}`, parentRow: '', data: { f_qty: v }, calc: {}, hlc: {}, seq: i, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '' });
const rows = [row(0, 10), row(1, 20), row(2, 40), row(3, null)];

describe('color scales', () => {
  it('reads the spread of a number column', () => {
    expect(scaleStats(rows, qty)).toEqual({ min: 10, max: 40, median: 20 });
    expect(scaleStats([row(0, 'x')], qty)).toBeNull();
  });

  it('mixes two or three hues by position', () => {
    const stats = { min: 0, max: 100, median: 20 };
    expect(scaleColor(['red', 'green'], 25, stats)).toBe('color-mix(in oklab, var(--hue-green-fill) 25%, var(--hue-red-fill))');
    expect(scaleColor(['red', 'yellow', 'green'], 10, stats)).toBe('color-mix(in oklab, var(--hue-yellow-fill) 50%, var(--hue-red-fill))');
    expect(scaleColor(['red', 'yellow', 'green'], 60, stats)).toBe('color-mix(in oklab, var(--hue-green-fill) 50%, var(--hue-yellow-fill))');
  });

  it('sizes data bars from zero', () => {
    expect(barShare(20, { min: 10, max: 40, median: 20 })).toBe(0.5);
    expect(barShare(-5, { min: -10, max: 10, median: 0 })).toBe(0.25);
  });

  it('colors only the cells of the rule field that hold numbers', () => {
    const view = { ...newViewDef('v', 'Grid'), colors: [{ id: 'c1', kind: 'scale' as const, filter: { all: [] }, target: 'cell' as const, field: 'f_qty', color: 'red', scale: ['red', 'green'] }, { id: 'c2', kind: 'bar' as const, filter: { all: [] }, target: 'cell' as const, field: 'f_qty', color: 'blue' }] };
    const at = cellScales(doc, view, rows);
    expect(at(rows[2] as BaseRow, 'f_qty')).toEqual({ style: { background: 'color-mix(in oklab, var(--hue-green-fill) 100%, var(--hue-red-fill))' }, bar: { share: 1, hue: 'blue' } });
    expect(at(rows[3] as BaseRow, 'f_qty')).toBeUndefined();
    expect(at(rows[0] as BaseRow, 'other')).toBeUndefined();
  });
});
