/**
 * @file dashboardRange.test.ts
 * @description The dashboard's range and pick controls: which condition each range gives, which fields they work on by default and when switched off, and how they join the filter bar.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { emptyBaseDoc, newViewDef, type ViewDef } from '@/items/bases/types';
import { addField } from '../docOps';
import { joinBar, pickField, pickFilter, rangeField, rangeFilter, readRange } from './dashboardRange';

const today = new Date(2026, 9, 21);

function fixture() {
  const a = addField(emptyBaseDoc(), 'Category', 'select');
  const b = addField(a.doc, 'Date', 'date');
  const c = addField(b.doc, 'Account', 'select');
  return { doc: c.doc, category: a.id, date: b.id, account: c.id };
}
const view = (config: ViewDef['config'] = {}): ViewDef => ({ ...newViewDef('v', 'Dash', 'dashboard'), config });

describe('rangeFilter', () => {
  it('uses the calendar month and year', () => {
    expect(rangeFilter('month', 'f', today)).toEqual({ field: 'f', op: 'thisMonth' });
    expect(rangeFilter('year', 'f', today)).toEqual({ field: 'f', op: 'thisYear' });
  });

  it('runs 3 months from the first day two months back to the end of this month', () => {
    expect(rangeFilter('3months', 'f', today)).toEqual({ field: 'f', op: 'between', value: ['2026-08-01', '2026-10-31'] });
    // Across a year end.
    expect(rangeFilter('3months', 'f', new Date(2026, 0, 15))).toEqual({ field: 'f', op: 'between', value: ['2025-11-01', '2026-01-31'] });
  });

  it('has no condition for All or without a date field', () => {
    expect(rangeFilter('all', 'f', today)).toBeNull();
    expect(rangeFilter('month', '', today)).toBeNull();
  });
});

describe('readRange', () => {
  it('defaults to All and ignores unknown values', () => {
    expect(readRange(view())).toBe('all');
    expect(readRange(view({ range: 'year' }))).toBe('year');
    expect(readRange(view({ range: 'decade' }))).toBe('all');
  });
});

describe('the fields', () => {
  it('default to the first date field and the first choice field', () => {
    const { doc, date, category } = fixture();
    expect(rangeField(doc, view())?.id).toBe(date);
    expect(pickField(doc, view())?.id).toBe(category);
  });

  it('follow the view\'s choice, and stay off when it was switched off', () => {
    const { doc, account } = fixture();
    expect(pickField(doc, view({ pickField: account }))?.id).toBe(account);
    expect(pickField(doc, view({ pickField: '' }))).toBeUndefined();
    // A field of the wrong type falls back to the default.
    expect(rangeField(doc, view({ rangeField: account }))?.type).toBe('date');
  });
});

describe('pickFilter and joinBar', () => {
  it('filters on one option, or on nothing for "all"', () => {
    const { doc, category } = fixture();
    const field = doc.fields[category];
    expect(pickFilter(field, 'o1')).toEqual({ field: category, op: 'is', value: 'o1' });
    expect(pickFilter(field, null)).toBeNull();
    expect(pickFilter(undefined, 'o1')).toBeNull();
  });

  it('adds only the conditions that exist to the bar', () => {
    const bar = { all: [] };
    expect(joinBar(bar, null, null)).toBe(bar);
    expect(joinBar(bar, { field: 'f', op: 'thisMonth' }, null)).toEqual({ all: [bar, { field: 'f', op: 'thisMonth' }] });
  });
});
