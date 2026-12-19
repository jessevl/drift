/**
 * @file evaluate.test.ts
 * @description The client's filter, sort and group evaluation against the shared vectors the server's query compiler also passes (shared/base-query-vectors.json), plus aggregates, group keys and the filter count.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { activeFilter, aggregateCells, filterCount, groupKeysOf, matchesFilter, rowComparator, searchTextOf, type EvalContext } from './evaluate';
import { evaluateFormulaField } from './formula/cells';
import { toJson } from './formula/value';
import { NO_FILTER, liveFields, readBaseDoc, type BaseRow, type FilterNode, type SortSpec } from './types';

interface Vectors {
  doc: unknown;
  today: string;
  rows: { id: string; order: string; data: Record<string, unknown> }[];
  cases: { name: string; filter?: FilterNode; sorts?: SortSpec[]; search?: string; expect: string[] }[];
}

const vectors = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../../../shared/base-query-vectors.json'), 'utf8')) as Vectors;
const doc = readBaseDoc(JSON.stringify(vectors.doc));
const ctx: EvalContext = { doc, me: 'user1', today: vectors.today };

const rows: BaseRow[] = vectors.rows.map((r) => ({
  id: r.id,
  base: 'base',
  workspace: 'ws',
  order: r.order,
  parentRow: '',
  data: r.data,
  calc: {},
  hlc: {},
  seq: 0,
  created: '2026-01-01T00:00:00.000Z',
  updated: '2026-01-01T00:00:00.000Z',
  createdBy: 'user1',
  updatedBy: 'user1',
  deleted: '',
}));
// The formula fields are computed here, as the server stores them in calc.
for (const row of rows) for (const f of liveFields(doc)) if (f.type === 'formula') row.calc[f.id] = toJson(evaluateFormulaField(doc, f, row, Date.parse('2026-03-10T12:00:00Z')));

const nameOf = (row: BaseRow) => String(row.data.f_name);

describe('shared query vectors', () => {
  for (const c of vectors.cases) {
    it(c.name, () => {
      let result = rows.filter((r) => matchesFilter(r, c.filter ?? NO_FILTER, ctx));
      const needle = (c.search ?? '').trim().toLowerCase();
      if (needle) result = result.filter((r) => searchTextOf(r, doc).includes(needle));
      result = [...result].sort(rowComparator(c.sorts ?? [], doc));
      expect(result.map(nameOf)).toEqual(c.expect);
    });
  }
});

describe('groups, aggregates and counts', () => {
  const field = (id: string) => {
    const f = doc.fields[id];
    if (!f) throw new Error(id);
    return f;
  };

  it('puts a multi-select row in one group per element, and empty cells in the empty group', () => {
    const keys = rows.map((r) => groupKeysOf(r, { field: 'f_tags', dir: 'asc' }, doc));
    expect(keys).toEqual([['t_a'], ['t_a', 't_b'], [''], ['t_c'], ['t_b', 't_c']]);
  });

  it('buckets dates', () => {
    const banana = rows[1];
    if (!banana) throw new Error('row');
    expect(groupKeysOf(banana, { field: 'f_due', dir: 'asc', bucket: 'month' }, doc)).toEqual(['2026-03']);
    expect(groupKeysOf(banana, { field: 'f_due', dir: 'asc', bucket: 'quarter' }, doc)).toEqual(['2026-Q1']);
    expect(groupKeysOf(banana, { field: 'f_due', dir: 'asc', bucket: 'week' }, doc)).toEqual(['2026-03-09']);
    expect(groupKeysOf(banana, { field: 'f_due', dir: 'asc', bucket: 'year' }, doc)).toEqual(['2026']);
  });

  it('computes the footer aggregates', () => {
    expect(aggregateCells(rows, field('f_qty'), 'sum')).toBe(20);
    expect(aggregateCells(rows, field('f_qty'), 'average')).toBe(5);
    expect(aggregateCells(rows, field('f_qty'), 'median')).toBe(4);
    expect(aggregateCells(rows, field('f_qty'), 'min')).toBe(3);
    expect(aggregateCells(rows, field('f_qty'), 'max')).toBe(9);
    expect(aggregateCells(rows, field('f_qty'), 'range')).toBe(6);
    expect(aggregateCells(rows, field('f_qty'), 'empty')).toBe(1);
    expect(aggregateCells(rows, field('f_qty'), 'countUnique')).toBe(3);
    expect(aggregateCells(rows, field('f_qty'), 'percentFilled')).toBe(80);
    expect(aggregateCells(rows, field('f_done'), 'checked')).toBe(40);
    expect(aggregateCells(rows, field('f_due'), 'earliest')).toBe('2025-12-31');
    expect(aggregateCells(rows, field('f_due'), 'latest')).toBe('2026-04-15');
    expect(aggregateCells([], field('f_qty'), 'average')).toBeNull();
    expect(aggregateCells(rows, field('f_qty'), 'none')).toBeNull();
  });

  it('counts the conditions of a nested filter', () => {
    expect(filterCount(NO_FILTER)).toBe(0);
    expect(filterCount({ all: [{ field: 'f_name', op: 'is', value: 'x' }, { any: [{ field: 'f_qty', op: 'gt', value: 1 }, { field: 'f_done', op: 'checked' }] }] })).toBe(3);
  });

  it('ignores a condition on a field that no longer exists', () => {
    expect(matchesFilter(rows[0] as BaseRow, { field: 'f_gone', op: 'is', value: 'x' }, ctx)).toBe(true);
  });

  it('drops conditions that are not finished, so a new one hides nothing', () => {
    const tree: FilterNode = { all: [{ field: 'f_name', op: 'is', value: '' }, { field: 'f_qty', op: 'gt' }, { field: 'f_done', op: 'checked' }, { field: 'f_gone', op: 'is', value: 'x' }, { any: [{ field: 'f_qty', op: 'between', value: [1, undefined] }] }] };
    expect(activeFilter(tree, doc)).toEqual({ all: [{ field: 'f_done', op: 'checked' }] });
    expect(activeFilter({ field: 'f_name', op: 'isEmpty' }, doc)).toEqual({ field: 'f_name', op: 'isEmpty' });
  });
});
