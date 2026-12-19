/**
 * @file charts.test.ts
 * @description Unit tests of the chart pieces that need no DOM: spec defaults, the aggregate request, drill-down filters and date bucket ranges, the model (sort, hidden groups, omit zero, cumulative, date gap fill, series), ticks, layouts for every chart type, keyboard neighbours, export token resolution and dashboard blocks.
 */
import { describe, expect, it } from 'vitest';
import { newViewDef, type BaseDoc } from '@/items/bases/types';
import { buildChartModel, fillBuckets, formatValue } from './chartModel';
import { buildAggregateRequest, bucketRange, drillFilter, OTHER_KEY, readChartSpec, type ChartSpec } from './chartSpec';
import { resolveTokens } from './exportChart';
import { readBlocks } from './dashboardBlocks';
import { layoutChart, neighbor } from './layout';
import { niceTicks } from './scales';

const doc: BaseDoc = {
  version: 1,
  primaryField: 'f_name',
  fields: {
    f_name: { id: 'f_name', name: 'Name', type: 'text', config: {} },
    f_cat: { id: 'f_cat', name: 'Category', type: 'select', config: { options: [{ id: 'o1', name: 'Rent' }, { id: 'o2', name: 'Food' }] } },
    f_amt: { id: 'f_amt', name: 'Amount', type: 'number', config: {} },
    f_date: { id: 'f_date', name: 'Date', type: 'date', config: {} },
    f_acc: { id: 'f_acc', name: 'Account', type: 'select', config: { options: [{ id: 'a1', name: 'Checking' }, { id: 'a2', name: 'Card' }] } },
  },
  fieldOrder: ['f_name', 'f_cat', 'f_amt', 'f_date', 'f_acc'],
  views: {},
  viewOrder: [],
  autoSeq: 1,
};
const spec = (raw: Record<string, unknown>): ChartSpec => readChartSpec(doc, raw);

describe('spec', () => {
  it('fills defaults and drops unknown fields', () => {
    const s = spec({ x: { field: 'gone' }, y: { agg: 'sum', field: 'nope' } });
    expect(s.x.field).toBe('');
    expect(s.y.agg).toBe('count');
    expect(s.style.height).toBe('M');
    expect(s.style.legend).toBe(true);
  });
  it('builds the aggregate request with the series, the measure and the group limit', () => {
    const s = spec({ type: 'bar', x: { field: 'f_cat', sort: 'value' }, y: { agg: 'sum', field: 'f_amt' }, groupBy: { field: 'f_acc' } });
    const r = buildAggregateRequest(s, undefined);
    expect(r.groupBy?.map((g) => g.field)).toEqual(['f_cat', 'f_acc']);
    expect(r.measures).toEqual([{ agg: 'sum', field: 'f_amt' }]);
    expect(r.sort).toBe('value');
    expect(r.limit).toBe(200);
    // Past the limit the rest fold into "Other" (20 series), a number has no groups to fold.
    expect(r).toMatchObject({ other: true, seriesLimit: 20 });
    expect(buildAggregateRequest(spec({ type: 'number' }), undefined).groupBy).toEqual([]);
    expect(buildAggregateRequest(spec({ type: 'number' }), undefined).other).toBeUndefined();
  });
  it('ignores the series field for a donut', () => {
    expect(buildAggregateRequest(spec({ type: 'donut', x: { field: 'f_cat' }, groupBy: { field: 'f_acc' } }), undefined).groupBy).toHaveLength(1);
  });
  it('computes the days a bucket covers', () => {
    expect(bucketRange('2026-02', 'month')).toEqual(['2026-02-01', '2026-02-28']);
    expect(bucketRange('2026-Q3', 'quarter')).toEqual(['2026-07-01', '2026-09-30']);
    expect(bucketRange('2026-09-07', 'week')).toEqual(['2026-09-07', '2026-09-13']);
    expect(bucketRange('2026', 'year')).toEqual(['2026-01-01', '2026-12-31']);
  });
  it('makes the drill-down filter of a point', () => {
    const s = spec({ x: { field: 'f_date', bucket: 'month' }, groupBy: { field: 'f_acc' } });
    const f = drillFilter(doc, s, undefined, '2026-09', 'a1');
    expect(JSON.stringify(f)).toContain('"op":"between","value":["2026-09-01","2026-09-30"]');
    expect(JSON.stringify(f)).toContain('"field":"f_acc","op":"is","value":"a1"');
    expect(JSON.stringify(drillFilter(doc, spec({ x: { field: 'f_cat' } }), undefined, '', null))).toContain('isEmpty');
  });
  it('drills into "Other" as none of the keys shown, where a filter can say it', () => {
    const s = spec({ x: { field: 'f_cat' }, groupBy: { field: 'f_name' } });
    expect(drillFilter(doc, s, undefined, OTHER_KEY, 'Ann', { x: ['o1', '', OTHER_KEY], series: [] })).toEqual({
      all: [{ all: [] }, { all: [{ field: 'f_cat', op: 'isNone', value: ['o1'] }, { field: 'f_cat', op: 'isNotEmpty' }] }, { field: 'f_name', op: 'is', value: 'Ann' }],
    });
    expect(JSON.stringify(drillFilter(doc, s, undefined, 'o1', OTHER_KEY, { x: [], series: ['Ann', 'Bo'] }))).toContain(JSON.stringify({ all: [{ field: 'f_name', op: 'isNot', value: 'Ann' }, { field: 'f_name', op: 'isNot', value: 'Bo' }, { field: 'f_name', op: 'isNotEmpty' }] }));
    expect(drillFilter(doc, spec({ x: { field: 'f_date', bucket: 'month' } }), undefined, OTHER_KEY, null)).toBeNull();
  });
});

describe('the Other group', () => {
  it('reads the folded keys as "Other", last in every order, and keeps every pair the server sends', () => {
    const groups = [
      { key: [null, 'a1'], count: 4, values: [90], other: [true, false] },
      { key: ['o2', null], count: 1, values: [7], other: [false, true] },
      { key: ['o2', 'a1'], count: 1, values: [10] },
    ];
    const m = buildChartModel(doc, spec({ type: 'bar', x: { field: 'f_cat', sort: 'value' }, groupBy: { field: 'f_acc' } }), groups, true);
    expect(m.categories.map((c) => c.label)).toEqual(['Food', 'Other']);
    expect(m.legend.map((l) => l.label)).toEqual(['Checking', 'Other']);
    expect(m.values).toEqual([
      [10, 90],
      [7, 0],
    ]);
    expect(fillBuckets(['2026-01', OTHER_KEY, '2026-03'], 'month')).toEqual(['2026-01', '2026-02', '2026-03', OTHER_KEY]);
  });
  it('bridges a line over a point with no rows instead of drawing an average of 0', () => {
    const s = spec({ type: 'line', x: { field: 'f_cat' }, y: { agg: 'average', field: 'f_amt' }, groupBy: { field: 'f_acc' } });
    const m = buildChartModel(doc, s, [{ key: ['o1', 'a1'], count: 1, values: [5] }, { key: ['o2', 'a2'], count: 1, values: [6] }], false);
    const marks = layoutChart(m, s, doc.fields.f_amt, 600, 300).marks;
    expect(marks).toHaveLength(2);
  });
});

describe('model', () => {
  const groups = [
    { key: ['o1', 'a1'], count: 2, values: [30] },
    { key: ['o2', 'a1'], count: 1, values: [10] },
    { key: ['o2', 'a2'], count: 1, values: [5] },
    { key: [null, 'a2'], count: 1, values: [0] },
  ];
  const base = { x: { field: 'f_cat' }, y: { agg: 'sum', field: 'f_amt' }, groupBy: { field: 'f_acc' } };
  it('orders by option, names groups and builds series', () => {
    const m = buildChartModel(doc, spec(base), groups, false);
    expect(m.categories.map((c) => c.label)).toEqual(['Rent', 'Food', 'No value']);
    expect(m.series.map((s) => s.label)).toEqual(['Checking', 'Card']);
    expect(m.values).toEqual([[30, 10, 0], [0, 5, 0]]);
    expect(m.total).toBe(45);
  });
  it('sorts by value, descending, and omits zero', () => {
    expect(buildChartModel(doc, spec({ ...base, x: { field: 'f_cat', sort: 'value' } }), groups, false).categories[0]?.label).toBe('Rent');
    expect(buildChartModel(doc, spec({ ...base, x: { field: 'f_cat', sort: 'desc' } }), groups, false).categories[0]?.label).toBe('No value');
    expect(buildChartModel(doc, spec({ ...base, x: { field: 'f_cat', omitZero: true } }), groups, false).categories.map((c) => c.label)).toEqual(['Rent', 'Food']);
  });
  it('hides categories and series and keeps colors stable', () => {
    const m = buildChartModel(doc, spec({ ...base, x: { field: 'f_cat', hidden: ['o1'] }, groupBy: { field: 'f_acc', hidden: ['a1'] } }), groups, false);
    expect(m.categories.map((c) => c.key)).toEqual(['o2', '']);
    expect(m.allCategories.filter((c) => c.hidden).map((c) => c.key)).toEqual(['o1']);
    expect(m.series).toHaveLength(1);
    expect(m.series[0]?.color).toBe(1);
    expect(m.legend).toHaveLength(2);
  });
  it('accumulates values', () => {
    const m = buildChartModel(doc, spec({ x: { field: 'f_cat' }, y: { agg: 'sum', field: 'f_amt', cumulative: true } }), [{ key: ['o1'], count: 1, values: [30] }, { key: ['o2'], count: 1, values: [10] }], false);
    expect(m.values[0]).toEqual([30, 40]);
  });
  it('fills missing date buckets with zero unless omitted', () => {
    const g = [{ key: ['2026-01'], count: 1, values: [1] }, { key: ['2026-04'], count: 1, values: [2] }];
    const s = { type: 'line', x: { field: 'f_date', bucket: 'month' } };
    expect(buildChartModel(doc, spec(s), g, false).values[0]).toEqual([1, 0, 0, 2]);
    expect(buildChartModel(doc, spec({ ...s, x: { field: 'f_date', bucket: 'month', omitZero: true } }), g, false).values[0]).toEqual([1, 2]);
    expect(fillBuckets(['2026-Q4', '2027-Q2'], 'quarter')).toEqual(['2026-Q4', '2027-Q1', '2027-Q2']);
  });
  it('formats and handles a number chart', () => {
    expect(buildChartModel(doc, spec({ type: 'number', y: { agg: 'sum', field: 'f_amt' } }), [{ key: [], count: 3, values: [1234.5] }], false).values).toEqual([[1234.5]]);
    expect(formatValue(spec({ y: { agg: 'percentChecked', field: 'f_amt' } }), undefined, 12.34)).toBe('12.3%');
  });
});

describe('layout', () => {
  const groups = [{ key: ['o1'], count: 2, values: [30] }, { key: ['o2'], count: 1, values: [10] }];
  const types = ['bar', 'barH', 'line', 'area', 'donut'] as const;
  for (const type of types) {
    it(`lays out a ${type} chart with one named mark per point`, () => {
      const s = spec({ type, x: { field: 'f_cat' }, y: { agg: 'sum', field: 'f_amt' }, style: { dataLabels: 'value', referenceLine: { value: 20, label: 'Goal' } } });
      const l = layoutChart(buildChartModel(doc, s, groups, false), s, undefined, 600, 320);
      expect(l.marks).toHaveLength(2);
      expect(l.marks[0]?.aria).toContain('Rent');
      expect(l.marks.every((m) => m.text?.value)).toBe(true);
      if (type !== 'donut') expect(l.reference?.label).toBe('Goal');
      else expect(l.center?.value).toBe('40');
    });
  }
  it('stacks series', () => {
    const s = spec({ type: 'bar', x: { field: 'f_cat' }, y: { agg: 'sum', field: 'f_amt' }, groupBy: { field: 'f_acc' } });
    const l = layoutChart(buildChartModel(doc, s, [{ key: ['o1', 'a1'], count: 1, values: [10] }, { key: ['o1', 'a2'], count: 1, values: [10] }], false), s, undefined, 600, 320);
    const [a, b] = l.marks.map((m) => m.shape);
    expect(a?.kind === 'rect' && b?.kind === 'rect' && Math.abs(a.y - (b.y + b.h)) < 0.01).toBe(true);
  });
  it('picks round ticks', () => {
    expect(niceTicks(0, 87, 5).values).toEqual([0, 20, 40, 60, 80, 100]);
  });
});

describe('keyboard and export', () => {
  const s = spec({ type: 'bar', x: { field: 'f_cat' }, groupBy: { field: 'f_acc' } });
  const l = layoutChart(buildChartModel(doc, s, [{ key: ['o1', 'a1'], count: 1, values: [1] }, { key: ['o2', 'a1'], count: 1, values: [1] }, { key: ['o1', 'a2'], count: 1, values: [1] }], false), s, undefined, 600, 320);
  it('moves across categories and series with the arrow keys', () => {
    const first = l.marks[0];
    if (!first) throw new Error('no mark');
    expect(neighbor(l.marks, first, 'ArrowRight', false, false)?.cat).toBe(1);
    expect(neighbor(l.marks, first, 'ArrowDown', false, false)?.series).toBe(1);
    expect(neighbor(l.marks, first, 'ArrowLeft', false, false)).toBeUndefined();
  });
  it('resolves tokens for a standalone file', () => {
    expect(resolveTokens('<g style="fill:var(--chart-1)" stroke="var(--paper)"/>', { getPropertyValue: (n: string) => (n === '--chart-1' ? ' #3a78c9' : '#fff') })).toBe('<g style="fill:#3a78c9" stroke="#fff"/>');
  });
  it('reads dashboard blocks and drops malformed ones', () => {
    const v = { ...newViewDef('v', 'D', 'dashboard'), config: { blocks: [{ id: 'a', kind: 'chart', span: 3 }, { id: 'b', kind: 'x' }, 7, { id: 'c', kind: 'text', text: 'hi' }] } };
    expect(readBlocks(v).map((b) => [b.id, b.span])).toEqual([['a', 3], ['c', 2]]);
  });
});
