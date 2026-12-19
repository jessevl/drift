/**
 * @file aggregates.test.ts
 * @description The cache of footer and group-header results: computed once per rows array and field definition, so a render that changes no row computes nothing; a new rows array or a changed field computes again.
 */
import { describe, expect, it } from 'vitest';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { aggregateCache, aggregateText } from './aggregates';

const qty: FieldDef = { id: 'f_qty', name: 'Qty', type: 'number', config: {} };
const row = (i: number, n: number): BaseRow => ({
  id: `row${String(i).padStart(12, '0')}`, base: 'b', workspace: 'w', order: `V${i}`, parentRow: '', data: { f_qty: n }, calc: {}, hlc: {}, seq: i,
  created: '', updated: '', createdBy: '', updatedBy: '', deleted: '',
});

describe('aggregateCache', () => {
  it('computes a result once per rows array, field and aggregate', () => {
    const value = aggregateCache();
    const rows = [row(1, 2), row(2, 3)];
    expect(value(rows, qty, 'sum')).toBe('5');
    // The same array (a render that changed no row) reads the cache: a change made behind its back does not show.
    (rows[0] as BaseRow).data.f_qty = 100;
    expect(value(rows, qty, 'sum')).toBe('5');
    expect(value(rows, qty, 'max')).toBe('100'); // another aggregate is its own entry
    // A new rows array (a row changed, a page loaded) computes again.
    expect(value([...rows], qty, 'sum')).toBe('103');
    // So does a changed field definition.
    expect(value(rows, { ...qty }, 'sum')).toBe('103');
  });

  it('feeds the footer text', () => {
    const value = aggregateCache();
    const rows = [row(1, 2), row(2, 3)];
    expect(aggregateText(rows, qty, 'average', value)).toBe('Average 2.5');
    expect(aggregateText(rows, qty, 'none', value)).toBe('');
  });
});
