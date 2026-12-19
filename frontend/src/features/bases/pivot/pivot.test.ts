/**
 * @file pivot.test.ts
 * @description Tests of the pivot spec (reader defaults, dropped fields, limits, the request and the totals each "show as" mode needs) and the pivot model (headers, subtotal and total lines, collapsed groups, "% of" shares from the totals, number formats, heat, drill-down filters with "Other").
 */
import { describe, expect, it } from 'vitest';
import type { PivotResult } from '@/api/baseRowsApi';
import { readBaseDoc } from '@/items/bases/types';
import { pivotSheet } from '../transfer/exportXlsx';
import { buildPivotModel, cellTitle, dimCondition } from './pivotModel';
import { buildPivotRequest, defaultPivotSpec, readPivotSpec } from './pivotSpec';

const doc = readBaseDoc(
  JSON.stringify({
    primaryField: 'f_name',
    fieldOrder: ['f_name', 'f_stat', 'f_due', 'f_price', 'f_done', 'f_tags', 'f_region'],
    fields: {
      f_name: { id: 'f_name', name: 'Name', type: 'text' },
      f_stat: { id: 'f_stat', name: 'Status', type: 'status', config: { options: [{ id: 'o_a', name: 'Open' }, { id: 'o_b', name: 'Done' }, { id: 'o_c', name: 'Lost' }] } },
      f_due: { id: 'f_due', name: 'Due', type: 'date' },
      f_price: { id: 'f_price', name: 'Price', type: 'number', config: { format: 'currency', currency: 'EUR', decimals: 0 } },
      f_done: { id: 'f_done', name: 'Done', type: 'checkbox' },
      f_tags: { id: 'f_tags', name: 'Tags', type: 'multiSelect', config: { options: [{ id: 't_a', name: 'A' }] } },
      f_region: { id: 'f_region', name: 'Region', type: 'text' },
    },
    views: {},
  }),
);

describe('pivot spec', () => {
  it('starts from a choice field by a date, counting and summing', () => {
    const spec = defaultPivotSpec(doc);
    expect(spec.rows.map((d) => d.field)).toEqual(['f_stat']);
    expect(spec.cols.map((d) => [d.field, d.bucket])).toEqual([['f_due', 'month']]);
    expect(spec.measures).toEqual([
      { agg: 'count', field: '' },
      { agg: 'sum', field: 'f_price' },
    ]);
    expect(spec.subtotals && spec.totals && !spec.heat && spec.show === 'value').toBe(true);
  });

  it('drops gone fields, repeated dimensions and what passes the limits', () => {
    const spec = readPivotSpec(doc, {
      rows: [{ field: 'f_gone' }, { field: 'f_stat', limit: 999 }, { field: 'f_stat' }, { field: 'f_region' }, { field: 'f_name' }],
      cols: [{ field: 'f_due', bucket: 'quarter' }, { field: 'f_done' }],
      measures: [{ agg: 'sum', field: 'f_gone' }, { agg: 'nope' }, { agg: 'count' }, { agg: 'sum', field: 'f_price' }, { agg: 'average', field: 'f_price' }, { agg: 'max', field: 'f_price' }, { agg: 'min', field: 'f_price' }],
      show: 'col',
      collapsed: ['"o_a"', 3],
    });
    expect(spec.rows.map((d) => [d.field, d.limit])).toEqual([
      ['f_stat', 200],
      ['f_region', 50],
    ]);
    expect(spec.cols.map((d) => d.field)).toEqual(['f_due']);
    expect(spec.measures.map((m) => m.agg)).toEqual(['count', 'sum', 'average', 'max']);
    expect(spec.show).toBe('col');
    expect(spec.collapsed).toEqual(['"o_a"']);
    // A text dimension starts by size, a status in option order.
    expect(spec.rows[1]).toMatchObject({ sort: 'total', dir: 'desc' });
    expect(spec.rows[0]).toMatchObject({ sort: 'key', dir: 'asc' });
  });

  it('asks for the totals the "show as" mode needs', () => {
    const spec = { ...defaultPivotSpec(doc), totals: false, show: 'col' as const };
    const req = buildPivotRequest(doc, spec, { all: [] }, 'x', new Date(2026, 2, 5));
    expect(req.totals).toEqual({ rows: false, cols: true, grand: false, subtotals: true });
    expect(req.rows[0]).toEqual({ field: 'f_stat', limit: 50, sort: 'key', dir: 'asc' });
    expect(req.cols[0]).toMatchObject({ field: 'f_due', bucket: 'month' });
    expect(req.measures).toEqual([{ agg: 'count' }, { agg: 'sum', field: 'f_price' }]);
    expect(req).toMatchObject({ search: 'x', today: '2026-03-05' });
  });
});

// Status (Open, Done, Other) by Done (unchecked, checked); one value, the sum of prices.
const result: PivotResult = {
  rowDims: [{ field: 'f_stat', keys: [{ value: 'o_a', label: 'Open' }, { value: 'o_b', label: 'Done' }, { value: null, other: true }], truncated: true }],
  colDims: [{ field: 'f_done', keys: [{ value: 0 }, { value: 1 }], truncated: false }],
  rows: [[0], [1], [2]],
  cols: [[0], [1]],
  values: [
    [
      [10, 30],
      [20, null],
      [5, 35],
    ],
  ],
  counts: [
    [1, 2],
    [2, 0],
    [1, 3],
  ],
  totals: [
    { row: [0], col: [], values: [40], count: 3 },
    { row: [1], col: [], values: [20], count: 2 },
    { row: [2], col: [], values: [40], count: 4 },
    { row: [], col: [0], values: [35], count: 4 },
    { row: [], col: [1], values: [65], count: 5 },
    { row: [], col: [], values: [100], count: 9 },
  ],
  truncated: { rows: true, cols: false, cells: false },
  rowsEpoch: 'e',
};
const spec = readPivotSpec(doc, { rows: [{ field: 'f_stat' }], cols: [{ field: 'f_done' }], measures: [{ agg: 'sum', field: 'f_price' }] });

describe('pivot model', () => {
  it('lays out keys, totals and the price format', () => {
    const model = buildPivotModel(doc, spec, result);
    expect(model.headers.map((level) => level.map((h) => [h.label, h.span]))).toEqual([
      [
        ['Unchecked', 1],
        ['Checked', 1],
        ['Total', 1],
      ],
    ]);
    expect(model.lines.map((l) => [l.kind, l.labels[0]])).toEqual([
      ['leaf', 'Open'],
      ['leaf', 'Done'],
      ['leaf', 'Other'],
      ['total', 'Total'],
    ]);
    const [open, done, , total] = model.lines;
    const [unchecked, checked, rowTotal] = model.columns;
    if (!open || !done || !total || !unchecked || !checked || !rowTotal) throw new Error('layout');
    expect(model.cell(open, checked).text).toBe(new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(30));
    expect(model.cell(done, checked)).toMatchObject({ value: null, text: '', count: 0 });
    expect(model.cell(total, rowTotal).value).toBe(100);
    expect(model.notes).toEqual(['Rows past the limit are together in Other.']);
  });

  it('shows shares of the row, the column and the whole from the totals', () => {
    const share = (show: 'row' | 'col' | 'total') => {
      const model = buildPivotModel(doc, { ...spec, show }, result);
      const [open] = model.lines;
      const [, checked] = model.columns;
      return open && checked ? model.cell(open, checked) : null;
    };
    expect(share('row')).toMatchObject({ shown: 0.75 });
    expect(share('col')?.shown).toBeCloseTo(30 / 65);
    expect(share('total')).toMatchObject({ shown: 0.3, text: `${(30).toLocaleString()}%` });
  });

  it('shades leaf cells from the smallest to the biggest', () => {
    const model = buildPivotModel(doc, { ...spec, heat: true }, result);
    const [open, , other, total] = model.lines;
    const [unchecked, checked] = model.columns;
    if (!open || !other || !total || !unchecked || !checked) throw new Error('layout');
    expect(model.cell(other, unchecked).heat).toBe(0);
    expect(model.cell(other, checked).heat).toBe(1);
    expect(model.cell(total, checked).heat).toBeNull();
  });

  it('drills into a cell, and into "Other" as none of the shown options', () => {
    const model = buildPivotModel(doc, spec, result);
    const [open, , other, total] = model.lines;
    const [, checked] = model.columns;
    if (!open || !other || !total || !checked) throw new Error('layout');
    expect(model.drill(open, checked)).toEqual({ all: [{ field: 'f_stat', op: 'is', value: 'o_a' }, { field: 'f_done', op: 'checked' }] });
    expect(model.drill(other, checked)).toEqual({ all: [{ all: [{ field: 'f_stat', op: 'isNone', value: ['o_a', 'o_b'] }, { field: 'f_stat', op: 'isNotEmpty' }] }, { field: 'f_done', op: 'checked' }] });
    expect(model.drill(total, checked)).toEqual({ all: [{ field: 'f_done', op: 'checked' }] });
    expect(cellTitle(doc, spec, result, open, checked)).toBe('Open · Checked');
    // "Other" of a list or a date cannot be written as a filter.
    expect(dimCondition(doc, { field: 'f_tags', keys: [{ value: 't_a' }, { value: null, other: true }], truncated: true }, 1)).toBeNull();
    expect(dimCondition(doc, { field: 'f_tags', keys: [{ value: 't_a' }], truncated: false }, 0)).toEqual({ field: 'f_tags', op: 'contains', value: 't_a' });
    expect(dimCondition(doc, { field: 'f_due', bucket: 'month', keys: [{ value: '2026-02' }], truncated: false }, 0)).toEqual({ field: 'f_due', op: 'between', value: ['2026-02-01', '2026-02-28'] });
  });

  it('groups two row fields under subtotal lines that collapse', () => {
    const two: PivotResult = {
      rowDims: [
        { field: 'f_stat', keys: [{ value: 'o_a', label: 'Open' }, { value: 'o_b', label: 'Done' }], truncated: false },
        { field: 'f_region', keys: [{ value: 'North' }, { value: 'South' }], truncated: false },
      ],
      colDims: [],
      rows: [
        [0, 0],
        [0, 1],
        [1, 0],
      ],
      cols: [[]],
      values: [[[1], [2], [3]], [[10], [20], [30]]],
      counts: [[1], [2], [3]],
      totals: [
        { row: [0], col: [], values: [3, 15], count: 3 },
        { row: [1], col: [], values: [3, 30], count: 3 },
      ],
      truncated: { rows: false, cols: false, cells: false },
      rowsEpoch: 'e',
    };
    const twoSpec = readPivotSpec(doc, { rows: [{ field: 'f_stat' }, { field: 'f_region' }], measures: [{ agg: 'count' }, { agg: 'average', field: 'f_price' }], totals: false, collapsed: ['"o_b"'] });
    const model = buildPivotModel(doc, twoSpec, two);
    expect(model.headers).toEqual([[{ label: 'Count', start: 0, span: 1 }, { label: 'Average of Price', start: 1, span: 1 }]]);
    expect(model.lines.map((l) => [l.kind, ...l.labels, l.collapsed ?? false])).toEqual([
      ['subtotal', 'Open', '', false],
      ['leaf', '', 'North', false],
      ['leaf', '', 'South', false],
      ['subtotal', 'Done', '', true],
    ]);
    const [group] = model.lines;
    const [, average] = model.columns;
    if (!group || !average) throw new Error('layout');
    expect(model.cell(group, average).value).toBe(15);
    expect(model.rowNames).toEqual(['Status', 'Region']);
  });
});

describe('pivot sheet', () => {
  it('writes the pivot as it shows: row labels, header paths, numbers in the value format, shares as percentages', () => {
    const sheet = pivotSheet(doc, spec, buildPivotModel(doc, spec, result));
    expect(sheet.fields.map((f) => f.name)).toEqual(['Status', 'Unchecked', 'Checked', 'Total']);
    expect(sheet.fields[1]?.config).toMatchObject({ format: 'currency', currency: 'EUR' });
    expect(sheet.rows[0]).toEqual(['Open', 10, 30, 40]);
    expect(sheet.rows[3]).toEqual(['Total', 35, 65, 100]);
    const shares = pivotSheet(doc, { ...spec, show: 'total' }, buildPivotModel(doc, { ...spec, show: 'total' }, result));
    expect(shares.fields[1]?.config).toMatchObject({ format: 'percent' });
    expect(shares.rows[0]?.[2]).toBeCloseTo(30);
  });
});
