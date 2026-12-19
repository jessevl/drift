/**
 * @file windowGroups.test.ts
 * @description A grouped grid of a base read in windows: which groupings the server orders (list fields as a line per group and row), how its keys read as the device's, the lines laid out from the leaf group counts (nested headers, collapsed groups, row offsets and back), the visible row span a jump reads, and the footer and group header calculations planned and read from `/aggregate`.
 */
import { describe, expect, it } from 'vitest';
import { emptyBaseDoc, newViewDef, type BaseDoc, type FieldDef, type ViewDef } from '@/items/bases/types';
import { aggregatePlan, readAggregates, serverMeasure } from './serverAggregates';
import { buildWindowLayout, deviceKey, visibleRowSpan, windowGroupBy } from './windowGroups';

function fixture(): { doc: BaseDoc; view: ViewDef } {
  const doc = emptyBaseDoc();
  const fields: FieldDef[] = [
    { id: 'f_stat', name: 'Status', type: 'status', config: { options: [{ id: 'o_a', name: 'Open' }, { id: 'o_b', name: 'Done' }] } },
    { id: 'f_done', name: 'Done', type: 'checkbox', config: {} },
    { id: 'f_tags', name: 'Tags', type: 'multiSelect', config: { options: [] } },
    { id: 'f_qty', name: 'Qty', type: 'number', config: {} },
    { id: 'f_due', name: 'Due', type: 'date', config: {} },
    { id: 'f_note', name: 'Note', type: 'text', config: {} },
    { id: 'f_files', name: 'Files', type: 'attachment', config: {} },
  ];
  for (const f of fields) {
    doc.fields[f.id] = f;
    doc.fieldOrder.push(f.id);
  }
  const view: ViewDef = {
    ...newViewDef('v1', 'Grid'),
    groups: [
      { field: 'f_stat', dir: 'asc' },
      { field: 'f_done', dir: 'desc' },
    ],
    fields: [
      { id: 'f_qty', aggregate: 'sum' },
      { id: 'f_due', aggregate: 'latest' },
      { id: 'f_note', aggregate: 'countUnique' },
    ],
  };
  doc.views = { v1: view };
  doc.viewOrder = ['v1'];
  return { doc, view };
}

describe('windowGroupBy', () => {
  it('asks the server to order a grouped grid, by a list field too, but not by attachments nor another view type', () => {
    const { doc, view } = fixture();
    expect(windowGroupBy(doc, view)).toEqual([
      { field: 'f_stat', dir: 'asc' },
      { field: 'f_done', dir: 'desc' },
    ]);
    expect(windowGroupBy(doc, { ...view, groups: [{ field: 'f_due', dir: 'asc', bucket: 'month' }] })).toEqual([{ field: 'f_due', bucket: 'month', dir: 'asc' }]);
    expect(windowGroupBy(doc, { ...view, groups: [{ field: 'f_tags', dir: 'asc' }] })).toEqual([{ field: 'f_tags', dir: 'asc' }]);
    expect(windowGroupBy(doc, { ...view, groups: [{ field: 'f_files', dir: 'asc' }] })).toBeUndefined();
    expect(windowGroupBy(doc, { ...view, groups: [] })).toBeUndefined();
    expect(windowGroupBy(doc, { ...view, type: 'kanban' })).toBeUndefined();
  });
});

describe('deviceKey', () => {
  it('reads server keys as the device groups rows', () => {
    const { doc } = fixture();
    expect(deviceKey(doc, 'f_done', 1)).toBe('true');
    expect(deviceKey(doc, 'f_done', 0)).toBe('false');
    expect(deviceKey(doc, 'f_done', null)).toBe('false');
    expect(deviceKey(doc, 'f_stat', null)).toBe('');
    expect(deviceKey(doc, 'f_qty', 2.5)).toBe('2.5');
  });
});

describe('buildWindowLayout', () => {
  const groups = [
    { key: [null, 0], count: 2 },
    { key: ['o_a', 1], count: 3 },
    { key: ['o_a', 0], count: 1 },
    { key: ['o_b', 0], count: 4 },
  ];

  it('lays out nested headers and the rows of every group, by offset', () => {
    const { doc, view } = fixture();
    const layout = buildWindowLayout(doc, view, groups, new Set());
    // Empty (2: unchecked 2), Open (4: checked 3, unchecked 1), Done (4: unchecked 4): 7 headers and 10 rows
    expect(layout.total).toBe(17);
    expect(layout.lineAt(0)).toMatchObject({ kind: 'group', id: '/', label: 'Empty', count: 2, depth: 0, rowStart: 0 });
    expect(layout.lineAt(1)).toMatchObject({ kind: 'group', id: '//false', count: 2, depth: 1 });
    expect(layout.lineAt(2)).toEqual({ kind: 'row', offset: 0 });
    expect(layout.lineAt(4)).toMatchObject({ kind: 'group', id: '/o_a', label: 'Open', count: 4, rowStart: 2 });
    expect(layout.lineAt(5)).toMatchObject({ kind: 'group', id: '/o_a/true', label: 'Checked', count: 3 });
    expect(layout.lineAt(6)).toEqual({ kind: 'row', offset: 2 });
    expect(layout.lineAt(16)).toEqual({ kind: 'row', offset: 9 });
    expect(layout.lineAt(17)).toBeNull();
    expect(layout.lineOfRow(2)).toBe(6);
    expect(layout.lineOfRow(9)).toBe(16);
  });

  it('skips the lines of collapsed groups, which keep their counts', () => {
    const { doc, view } = fixture();
    const layout = buildWindowLayout(doc, view, groups, new Set(['/o_a']));
    expect(layout.total).toBe(17 - 6);
    expect(layout.lineAt(4)).toMatchObject({ kind: 'group', id: '/o_a', collapsed: true, count: 4 });
    expect(layout.lineAt(5)).toMatchObject({ kind: 'group', id: '/o_b' });
    expect(layout.lineOfRow(3)).toBeUndefined();
    expect(layout.lineOfRow(6)).toBe(7);
  });

  it('gives the row offsets on screen, headers skipped', () => {
    const { doc, view } = fixture();
    const layout = buildWindowLayout(doc, view, groups, new Set());
    expect(visibleRowSpan(layout, [4, 5, 6, 7, 8])).toEqual({ first: 2, last: 4 });
    expect(visibleRowSpan(layout, [0, 1])).toBeUndefined();
  });
});

describe('server aggregates', () => {
  it('asks the server only what it answers as the device does', () => {
    const { doc } = fixture();
    const f = (id: string) => doc.fields[id] as FieldDef;
    expect(serverMeasure(doc, f('f_qty'), 'sum')).toEqual({ agg: 'sum', field: 'f_qty' });
    expect(serverMeasure(doc, f('f_note'), 'sum')).toBeNull();
    expect(serverMeasure(doc, f('f_due'), 'latest')).toBeNull();
    expect(serverMeasure(doc, f('f_tags'), 'filled')).toBeNull();
    expect(serverMeasure(doc, f('f_done'), 'checked')).toEqual({ agg: 'percentChecked', field: 'f_done' });
    expect(serverMeasure(doc, f('f_tags'), 'count')).toEqual({ agg: 'count' });
  });

  it('plans the footer and one request per group level, and reads the answers by group id', () => {
    const { doc, view } = fixture();
    const plan = aggregatePlan(doc, view, '', '2026-11-13');
    expect(plan.map((p) => p.depth)).toEqual([-1, 0, 1]);
    expect(plan[1]?.request.groupBy).toEqual([{ field: 'f_stat' }]);
    expect(plan[0]?.request.measures).toEqual([
      { agg: 'sum', field: 'f_qty' },
      { agg: 'countUnique', field: 'f_note' },
    ]);
    const res = (groups: { key: (string | number | null)[]; count: number; values: number[] }[]) => ({ groups, truncated: false, rowsEpoch: '' });
    const read = readAggregates(doc, view, plan, [
      res([{ key: [], count: 10, values: [1234, 3] }]),
      res([
        { key: [null], count: 2, values: [5, 1] },
        { key: ['o_a'], count: 4, values: [7, 2] },
      ]),
      res([
        { key: ['o_a', 1], count: 3, values: [6, 1] },
        { key: ['o_a', null], count: 1, values: [1, 1] },
        { key: ['o_a', 0], count: 1, values: [0, 1] },
      ]),
    ]);
    expect(read.footer('f_qty', 'sum')).toBe('1,234');
    expect(read.footer('f_due', 'latest')).toBeUndefined();
    expect(read.count('/o_a')).toBe(4);
    expect(read.group('/o_a', 'f_note', 'countUnique')).toBe('2');
    expect(read.group('/o_a/true', 'f_qty', 'sum')).toBe('6');
    // No value and false are one group on the device: the server's two answers are left to the device.
    expect(read.count('/o_a/false')).toBeUndefined();
    expect(read.group('/o_b', 'f_qty', 'sum')).toBeUndefined(); // a group the server did not return
  });

  it('asks each group level for its counts even without footer calculations', () => {
    const { doc, view } = fixture();
    const plan = aggregatePlan(doc, { ...view, fields: [] }, 'abc', '2026-11-13');
    expect(plan.map((p) => [p.depth, p.request.measures, p.request.search])).toEqual([
      [0, [{ agg: 'count' }], 'abc'],
      [1, [{ agg: 'count' }], 'abc'],
    ]);
  });
});

describe('buildWindowLayout of a list group', () => {
  it('lays out a row under each of its elements, one line per (group, row) pair', () => {
    const { doc, view } = fixture();
    const byTags: ViewDef = { ...view, groups: [{ field: 'f_tags', dir: 'asc' }] };
    // Row offsets: 0 (no tags), 1-2 (t_a), 3-4 (t_b): a row tagged t_a and t_b is at offsets 2 and 3.
    const layout = buildWindowLayout(doc, byTags, [{ key: [null], count: 1 }, { key: ['t_a'], count: 2 }, { key: ['t_b'], count: 2 }], new Set(['/t_a']));
    expect(layout.total).toBe(6);
    expect([0, 1, 2, 3, 4, 5].map((n) => { const l = layout.lineAt(n); return l?.kind === 'group' ? `${l.id}:${l.count}` : `row ${l?.offset}`; })).toEqual(['/:1', 'row 0', '/t_a:2', '/t_b:2', 'row 3', 'row 4']);
    expect(layout.lineOfRow(2)).toBeUndefined();
    expect(layout.lineOfRow(4)).toBe(5);
  });
});
