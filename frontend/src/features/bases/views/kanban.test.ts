/**
 * @file kanban.test.ts
 * @description Tests of the kanban model: columns of options, checkboxes, multi-selects, members and date buckets; which columns a card falls in; the value a move writes (a multi-select swaps one option, a date moves into the bucket keeping its time); swimlanes; manual order; WIP limits; and drop positions.
 */
import { describe, expect, it } from 'vitest';
import { setCellNames } from '@/items/bases/format';
import { NO_FILTER, readBaseDoc, type BaseRow, type FieldDef, type ViewDef } from '@/items/bases/types';
import { bucketStart, buildBoard, columnsOf, dropPosition, keysOf, overLimit, valueForMove, valueForNew, type Axis } from './kanbanModel';
import { kanbanConfig } from './viewConfig';

const status: FieldDef = { id: 'f_s', name: 'Status', type: 'status', config: { options: [{ id: 'o1', name: 'To do' }, { id: 'o2', name: 'Done' }] } };
const tags: FieldDef = { id: 'f_t', name: 'Tags', type: 'multiSelect', config: { options: [{ id: 't1', name: 'Red' }, { id: 't2', name: 'Blue' }, { id: 't3', name: 'Green' }] } };
const owner: FieldDef = { id: 'f_o', name: 'Owner', type: 'member', config: {} };
const team: FieldDef = { id: 'f_m', name: 'Team', type: 'member', config: { multiple: true } };
const due: FieldDef = { id: 'f_d', name: 'Due', type: 'date', config: {} };
const box: FieldDef = { id: 'f_c', name: 'Done', type: 'checkbox', config: {} };

const row = (id: string, order: string, data: Record<string, unknown>): BaseRow => ({
  id, base: 'b', workspace: 'w', order, parentRow: '', data, calc: {}, hlc: {}, seq: 0, created: '2026-01-01T00:00:00.000Z', updated: '2026-01-01T00:00:00.000Z', createdBy: '', updatedBy: '', deleted: '',
});

const doc = readBaseDoc(
  JSON.stringify({
    primaryField: 'f_n',
    fieldOrder: ['f_n', 'f_s', 'f_t', 'f_o', 'f_m', 'f_d', 'f_c'],
    fields: { f_n: { id: 'f_n', name: 'Name', type: 'text' }, f_s: status, f_t: tags, f_o: owner, f_m: team, f_d: due, f_c: box },
    views: { v1: { id: 'v1', name: 'Board', type: 'kanban' } },
    viewOrder: ['v1'],
  }),
);

const axis = (field: FieldDef, bucket: Axis['bucket'] = 'week'): Axis => ({ field, bucket });
const board = (a: Axis, rows: BaseRow[], extra: Partial<Parameters<typeof buildBoard>[0]> = {}) =>
  buildBoard({ doc, axis: a, rows, cardOrder: {}, byManualOrder: false, members: [], today: '2026-11-13', ...extra });
const cells = (b: ReturnType<typeof buildBoard>, lane = '') => [...(b.lanes.find((l) => l.key === lane)?.cells ?? new Map<string, BaseRow[]>()).entries()].map(([k, rs]) => [k, rs.map((r) => r.id)]);

describe('kanban columns', () => {
  const rows = [row('a', 'a', { f_s: 'o1' }), row('b', 'b', { f_s: 'o2' }), row('c', 'c', {}), row('d', 'd', { f_s: 'gone' }), row('e', 'e', { f_s: 'o1' })];

  it('puts empty cells and deleted options in "No value" and keeps the option order', () => {
    expect(cells(board(axis(status), rows))).toEqual([
      ['', ['c', 'd']],
      ['o1', ['a', 'e']],
      ['o2', ['b']],
    ]);
  });

  it('orders a column by hand-moved positions when asked', () => {
    const b = board(axis(status), rows, { cardOrder: { e: '0' }, byManualOrder: true });
    expect(b.lanes[0]?.cells.get('o1')?.map((r) => r.id)).toEqual(['e', 'a']);
  });

  it('gives a checkbox two columns and writes booleans, and clears a select for "No value"', () => {
    const b = board(axis(box), [row('x', 'a', { f_c: true }), row('y', 'b', {})]);
    expect(b.columns.map((c) => [c.key, b.totals.get(c.key)])).toEqual([['false', 1], ['true', 1]]);
    expect(valueForMove(axis(box), false, 'false', 'true')).toBe(true);
    expect(valueForMove(axis(status), 'o1', 'o1', '')).toBeNull();
    expect(valueForMove(axis(status), 'o1', 'o1', 'o2')).toBe('o2');
    expect(valueForMove(axis(status), 'o1', 'o1', 'o1')).toBeUndefined();
    expect(keysOf(row('z', 'z', { f_s: 'o2' }), axis(status), doc)).toEqual(['o2']);
  });

  it('shows a multi-select card in each of its options and swaps only the one it was moved from', () => {
    const b = board(axis(tags), [row('m', 'a', { f_t: ['t1', 't2'] }), row('n', 'b', {})]);
    expect(cells(b)).toEqual([
      ['', ['n']],
      ['t1', ['m']],
      ['t2', ['m']],
      ['t3', []],
    ]);
    expect(valueForMove(axis(tags), ['t1', 't2'], 't1', 't3')).toEqual(['t2', 't3']);
    expect(valueForMove(axis(tags), ['t1', 't2'], 't1', 't2')).toEqual(['t2']);
    expect(valueForMove(axis(tags), ['t1'], 't1', '')).toBeNull();
    expect(valueForMove(axis(tags), null, '', 't2')).toEqual(['t2']);
    expect(valueForNew(axis(tags), 't3')).toEqual(['t3']);
  });

  it('makes a column per workspace member, by name, plus anyone a card names', () => {
    setCellNames({ member: (id) => ({ u1: 'Zoë', u2: 'Ada' })[id], row: () => undefined, item: () => undefined });
    try {
      const cols = columnsOf(axis(owner), doc, [row('r', 'a', { f_o: 'u9' })], ['u1', 'u2'], '2026-11-13');
      expect(cols.map((c) => c.label)).toEqual(['No one', 'Ada', 'u9', 'Zoë']);
      expect(valueForMove(axis(owner), 'u1', 'u1', 'u2')).toBe('u2');
      expect(valueForMove(axis(team), ['u1', 'u2'], 'u2', 'u9')).toEqual(['u1', 'u9']);
      expect(keysOf(row('t', 'a', { f_m: ['u1', 'u2'] }), axis(team), doc)).toEqual(['u1', 'u2']);
    } finally {
      setCellNames(null);
    }
  });

  it('buckets a date field without gaps, today included, and moves a card into a bucket keeping its time', () => {
    const rows2 = [row('p', 'a', { f_d: '2026-10-27' }), row('q', 'b', { f_d: { start: '2026-11-20T09:30', end: '2026-11-21T10:00' } }), row('s', 'c', {})];
    const cols = columnsOf(axis(due, 'week'), doc, rows2, [], '2026-11-13');
    expect(cols.map((c) => c.key)).toEqual(['', '2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16']);
    expect(cols[0]?.label).toBe('No date');
    expect(valueForMove(axis(due, 'week'), '2026-10-27', '2026-10-26', '2026-11-09')).toBe('2026-11-09');
    expect(valueForMove(axis(due, 'week'), { start: '2026-11-20T09:30', end: '2026-11-21T10:00' }, '2026-11-16', '2026-11-02')).toEqual({ start: '2026-11-02T09:30', end: '2026-11-03T10:00' });
    expect(valueForMove(axis(due, 'week'), '2026-10-27', '2026-10-26', '')).toBeNull();
    expect(columnsOf(axis(due, 'quarter'), doc, rows2, [], '2026-11-13').map((c) => c.key)).toEqual(['', '2026-Q4']);
    expect(bucketStart('2026-Q3', 'quarter')).toBe('2026-07-01');
    expect(bucketStart('2026-11', 'month')).toBe('2026-11-01');
    expect(bucketStart('2026', 'year')).toBe('2026-01-01');
    expect(valueForNew(axis(due, 'month'), '2026-12')).toBe('2026-12-01');
  });

  it('splits the board into swimlanes by the first grouping, a card in each lane its list cell names', () => {
    const rows3 = [row('a', 'a', { f_s: 'o1', f_t: ['t2'] }), row('b', 'b', { f_s: 'o2', f_t: ['t1', 't2'] }), row('c', 'c', { f_s: 'o1' })];
    const b = board(axis(status), rows3, { lanes: { field: 'f_t', dir: 'asc' } });
    expect(b.lanes.map((l) => [l.key, l.label, l.count])).toEqual([
      ['', 'Empty', 1],
      ['t1', 'Red', 1],
      ['t2', 'Blue', 2],
    ]);
    expect(cells(b, 't2')).toEqual([
      ['', []],
      ['o1', ['a']],
      ['o2', ['b']],
    ]);
    expect(b.totals.get('o2')).toBe(2);
  });

  it('warns over a WIP limit, never at it or without one', () => {
    expect(overLimit(4, 3)).toBe(true);
    expect(overLimit(3, 3)).toBe(false);
    expect(overLimit(9, undefined)).toBe(false);
    expect(overLimit(9, 0)).toBe(false);
  });

  it('reads the settings: date, member and multi-select columns, a bucket, WIP limits and a cover', () => {
    const v: ViewDef = { id: 'v1', name: 'Board', type: 'kanban', filter: NO_FILTER, sorts: [], groups: [], fields: [], colors: [], config: { groupField: 'f_d', bucket: 'month', wipLimits: { o1: 3, bad: -1, x: 'no' }, coverField: 'f_s' } };
    expect(kanbanConfig(doc, v)).toMatchObject({ groupField: 'f_d', bucket: 'month', wipLimits: { o1: 3 }, coverField: '' });
    expect(kanbanConfig(doc, { ...v, config: { groupField: 'f_n', bucket: 'fortnight' } })).toMatchObject({ groupField: 'f_s', bucket: 'week' });
  });
});

describe('kanban drops', () => {
  it('puts a dropped card strictly between its neighbours', () => {
    const others = [row('a', 'A', {}), row('b', 'C', {})];
    const key = dropPosition(others, 1, {});
    expect(key > 'A' && key < 'C').toBe(true);
    expect(dropPosition(others, 0, {}) < 'A').toBe(true);
    expect(dropPosition(others, 2, {}) > 'C').toBe(true);
  });
});
