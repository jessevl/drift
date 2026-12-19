/**
 * @file dashboard.test.ts
 * @description Unit tests of the 31e additions that need no DOM: scatter requests and layout, the number chart's period comparison, chart templates, dashboard blocks (reading, reorder, span and height steps, resize snapping), the filter bar's chips and the template charts of a new base.
 */
import { describe, expect, it } from 'vitest';

/** A value a test knows is there; fails the test with a clear message when it is not. */
function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error('expected a value');
  return v;
}
import { newViewDef, type BaseDoc } from '@/items/bases/types';
import { BASE_TEMPLATES, buildTemplate } from '../templates';
import { chartTemplates } from './chartTemplates';
import { buildAggregateRequest, buildPointsRequest, compareChange, comparePeriods, periodKey, readChartSpec, withDateRange } from './chartSpec';
import { barChips, chipText, moveTo, moveBy, readBarFilter, readBlocks, snapResize, stepHeight, stepSpan, type DashboardBlock } from './dashboardBlocks';
import { layoutScatter, nextDot } from './scatter';

const doc: BaseDoc = {
  version: 1,
  primaryField: 'f_name',
  fields: {
    f_name: { id: 'f_name', name: 'Name', type: 'text', config: {} },
    f_cat: { id: 'f_cat', name: 'Category', type: 'select', config: { options: [{ id: 'o1', name: 'Rent' }, { id: 'o2', name: 'Food' }] } },
    f_amt: { id: 'f_amt', name: 'Amount', type: 'number', config: {} },
    f_qty: { id: 'f_qty', name: 'Quantity', type: 'number', config: {} },
    f_date: { id: 'f_date', name: 'Date', type: 'date', config: {} },
  },
  fieldOrder: ['f_name', 'f_cat', 'f_amt', 'f_qty', 'f_date'],
  views: {},
  viewOrder: [],
  autoSeq: 1,
};
const spec = (raw: Record<string, unknown>) => readChartSpec(doc, raw);

describe('median and scatter specs', () => {
  it('reads median as a measure and keeps it in the request', () => {
    const s = spec({ type: 'bar', x: { field: 'f_cat' }, y: { agg: 'median', field: 'f_amt' } });
    expect(s.y.agg).toBe('median');
    expect(buildAggregateRequest(s, undefined).measures).toEqual([{ agg: 'median', field: 'f_amt' }]);
  });
  it('asks for points with the group and the size', () => {
    const s = spec({ type: 'scatter', x: { field: 'f_amt' }, y: { field: 'f_qty' }, groupBy: { field: 'f_cat' }, sizeField: 'f_amt' });
    expect(buildPointsRequest(s, undefined).points).toEqual({ x: 'f_amt', y: 'f_qty', group: 'f_cat', size: 'f_amt' });
    expect(buildPointsRequest(spec({ type: 'scatter', x: { field: 'f_amt' }, y: { field: 'f_qty' } }), undefined).points).toEqual({ x: 'f_amt', y: 'f_qty' });
  });
  it('drops a size field that no longer exists', () => {
    expect(spec({ type: 'scatter', sizeField: 'gone' }).sizeField).toBe('');
  });
});

describe('scatter layout', () => {
  const s = spec({ type: 'scatter', x: { field: 'f_amt' }, y: { field: 'f_qty' }, groupBy: { field: 'f_cat' }, sizeField: 'f_amt' });
  const points = [
    [10, 5, 'o1', 10],
    [30, 1, 'o2', 30],
    [20, 9, 'o1', 20],
  ];
  it('puts one dot per point in reading order, with a group color and a size', () => {
    const l = layoutScatter(doc, s, points, 600, 320);
    expect(l.dots.map((d) => d.x)).toEqual([10, 20, 30]);
    expect(l.dots[0]?.color).not.toBe(l.dots[1]?.color === l.dots[0]?.color ? -1 : l.dots[1]?.color);
    expect(must(l.dots[2]).r).toBeGreaterThan(must(l.dots[0]).r);
    expect(l.legend.map((e) => e.label)).toEqual(['Rent', 'Food']);
    expect(l.dots[0]?.aria).toBe('Amount 10, Quantity 5, Rent, Amount 10');
  });
  it('leaves out hidden groups and reports an empty chart', () => {
    const hidden = spec({ type: 'scatter', x: { field: 'f_amt' }, y: { field: 'f_qty' }, groupBy: { field: 'f_cat', hidden: ['o1'] } });
    expect(layoutScatter(doc, hidden, points, 600, 320).dots).toHaveLength(1);
    expect(layoutScatter(doc, s, [], 600, 320).empty).toBe(true);
  });
  it('moves between dots with the arrow keys', () => {
    const l = layoutScatter(doc, s, points, 600, 320);
    const [a, b] = l.dots;
    expect(nextDot(l.dots, must(a), 'ArrowRight')?.id).toBe(b?.id);
    expect(nextDot(l.dots, must(a), 'ArrowLeft')).toBeUndefined();
    expect(nextDot(l.dots, must(a), 'End')?.x).toBe(30);
  });
});

describe('compare to the previous period', () => {
  it('finds the period keys and ranges', () => {
    expect(periodKey(new Date(2026, 9, 20), 'month')).toBe('2026-10');
    expect(periodKey(new Date(2026, 9, 20), 'quarter')).toBe('2026-Q4');
    expect(periodKey(new Date(2026, 9, 20), 'week')).toBe('2026-10-19');
    const p = comparePeriods(new Date(2026, 0, 15), 'month');
    expect(p?.current).toEqual(['2026-01-01', '2026-01-31']);
    expect(p?.previous).toEqual(['2025-12-01', '2025-12-31']);
    expect(comparePeriods(new Date(2026, 0, 3), 'quarter')?.previous).toEqual(['2025-10-01', '2025-12-31']);
    expect(comparePeriods(new Date(2026, 2, 1), 'week')?.previous[1]).toBe('2026-02-22');
  });
  it('narrows the chart filter to a date range', () => {
    const s = withDateRange(spec({ type: 'number', compare: { field: 'f_date', period: 'month' } }), ['2026-10-01', '2026-10-31']);
    expect(JSON.stringify(s.filter)).toContain('{"field":"f_date","op":"between","value":["2026-10-01","2026-10-31"]}');
  });
  it('reads the change, and a previous value of zero has no percent', () => {
    expect(compareChange(120, 100)).toEqual({ diff: 20, percent: 20, direction: 'up' });
    expect(compareChange(50, 100).percent).toBe(-50);
    expect(compareChange(5, 0)).toMatchObject({ percent: null, direction: 'up' });
    expect(compareChange(3, 3).direction).toBe('same');
  });
  it('only keeps a date field for the comparison', () => {
    expect(spec({ type: 'number', compare: { field: 'f_amt' } }).compare.field).toBe('');
    expect(spec({ type: 'number', compare: { field: 'f_date', period: 'week' } }).compare).toEqual({ field: 'f_date', period: 'week' });
  });
});

describe('chart templates', () => {
  it('offers the ones that fit the fields', () => {
    const names = chartTemplates(doc).map((t) => t.id);
    expect(names).toEqual(expect.arrayContaining(['total', 'by-category', 'share', 'over-time', 'sum-by-category', 'median-by-category', 'running-total', 'scatter']));
    const scatter = chartTemplates(doc).find((t) => t.id === 'scatter');
    expect(scatter?.spec.type).toBe('scatter');
    expect(scatter?.spec.x.field).toBe('f_amt');
    expect(scatter?.spec.y.field).toBe('f_qty');
  });
  it('offers only the total when the base has no useful fields', () => {
    const bare: BaseDoc = { ...doc, fields: { f_name: must(doc.fields.f_name) }, fieldOrder: ['f_name'] };
    expect(chartTemplates(bare).map((t) => t.id)).toEqual(['total']);
  });
  it('base templates carry chart views and a dashboard', () => {
    const budget = BASE_TEMPLATES.find((t) => t.id === 'budget');
    expect(budget).toBeDefined();
    const { doc: made } = buildTemplate(must(budget));
    const views = Object.values(made.views);
    const chart = views.find((v) => v.type === 'chart');
    const dash = views.find((v) => v.type === 'dashboard');
    expect(readChartSpec(made, chart?.config.chart).x.field).not.toBe('');
    const blocks = dash ? readBlocks(dash) : [];
    expect(blocks).toHaveLength(3);
    expect(blocks.map((b) => readChartSpec(made, b.spec).type)).toEqual(['number', 'donut', 'area']);
    expect(readChartSpec(made, blocks[0]?.spec).compare.field).not.toBe('');
  });
});

const block = (id: string, patch: Partial<DashboardBlock> = {}): DashboardBlock => ({ id, kind: 'chart', span: 2, height: 'M', useFilter: true, ...patch });

describe('dashboard blocks', () => {
  it('reads every kind with defaults and drops the malformed', () => {
    const v = { ...newViewDef('v', 'D', 'dashboard'), config: { blocks: [{ id: 'a', kind: 'slice', viewId: 'v1', limit: 20 }, { id: 'b', kind: 'image', itemId: 'i1', height: 'XL' }, { id: 'c', kind: 'nope' }, 7, { id: 'd', kind: 'text', useFilter: false, span: 3 }, { id: 'e', kind: 'pivot', spec: { rows: [] } }] } };
    const bs = readBlocks(v);
    expect(bs.map((b) => b.kind)).toEqual(['slice', 'image', 'text', 'pivot']);
    expect(bs[0]).toMatchObject({ span: 2, height: 'M', useFilter: true, limit: 20, viewId: 'v1' });
    expect(bs[1]).toMatchObject({ height: 'XL', itemId: 'i1' });
    expect(bs[2]).toMatchObject({ span: 3, useFilter: false });
  });
  it('reorders by dropping a block on another, which takes its place', () => {
    const bs = [block('a'), block('b'), block('c')];
    expect(moveTo(bs, 'a', 'c').map((b) => b.id)).toEqual(['b', 'c', 'a']);
    expect(moveTo(bs, 'c', 'a').map((b) => b.id)).toEqual(['c', 'a', 'b']);
    expect(moveTo(bs, 'a', 'a')).toBe(bs);
    expect(moveTo(bs, 'a', 'zz')).toBe(bs);
  });
  it('moves one place and stops at the ends', () => {
    const bs = [block('a'), block('b'), block('c')];
    expect(moveBy(bs, 'b', 1).map((b) => b.id)).toEqual(['a', 'c', 'b']);
    expect(moveBy(bs, 'b', -1).map((b) => b.id)).toEqual(['b', 'a', 'c']);
    expect(moveBy(bs, 'a', -1)).toBe(bs);
    expect(moveBy(bs, 'c', 1)).toBe(bs);
  });
  it('keeps the span between 1 and 3 and the height between S and XL', () => {
    expect(stepSpan(3, 1)).toBe(3);
    expect(stepSpan(1, -1)).toBe(1);
    expect(stepSpan(2, 1)).toBe(3);
    expect(stepHeight('XL', 1)).toBe('XL');
    expect(stepHeight('S', -1)).toBe('S');
    expect(stepHeight('M', 2)).toBe('XL');
  });
  it('snaps a pointer drag to columns and height steps', () => {
    const start = { span: 1 as const, height: 'S' as const };
    expect(snapResize(start, { dx: 0, dy: 0 }, 300, 90)).toEqual(start);
    expect(snapResize(start, { dx: 310, dy: 100 }, 300, 90)).toEqual({ span: 2, height: 'M' });
    expect(snapResize(start, { dx: 2000, dy: 2000 }, 300, 90)).toEqual({ span: 3, height: 'XL' });
    expect(snapResize({ span: 3, height: 'XL' }, { dx: -2000, dy: -2000 }, 300, 90)).toEqual({ span: 1, height: 'S' });
    expect(snapResize(start, { dx: 100, dy: 40 }, 300, 90)).toEqual(start);
  });
});

describe('dashboard filter bar', () => {
  it('reads the saved filter and lists its conditions as chips', () => {
    const v = { ...newViewDef('v', 'D', 'dashboard'), config: { filter: { all: [{ field: 'f_cat', op: 'is', value: 'o2' }, { field: 'f_amt', op: '>', value: 50 }] } } };
    const bar = readBarFilter(v);
    expect(barChips(bar)).toHaveLength(2);
    expect(chipText(doc, must(barChips(bar)[0]))).toBe('Category is Food');
    expect(chipText(doc, must(barChips(bar)[1]))).toMatch(/^Amount .* 50$/);
    expect(readBarFilter(newViewDef('x', 'X', 'dashboard'))).toEqual({ all: [] });
  });
  it('counts a nested group as one chip', () => {
    const group = { any: [{ field: 'f_cat', op: 'is', value: 'o1' }, { field: 'f_cat', op: 'is', value: 'o2' }] };
    expect(chipText(doc, group)).toBe('2 conditions');
  });
});
