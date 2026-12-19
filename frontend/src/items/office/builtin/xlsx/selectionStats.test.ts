/**
 * @file selectionStats.test.ts
 * @description The status line's words for the selected cells.
 */
import { describe, expect, it } from 'vitest';
import type { RangeCell } from './rangeOps';
import { selectionStats } from './selectionStats';

const n = (value: number): RangeCell => ({ value: { kind: 'number', value }, formula: null });
const t = (value: string): RangeCell => ({ value: { kind: 'text', value }, formula: null });
const empty: RangeCell = { value: { kind: 'empty' }, formula: null };

describe('selectionStats', () => {
  it('sums, averages and counts the numbers of a block', () => {
    expect(selectionStats([[n(100), n(250)], [n(900), t('note')]])).toBe(`Sum ${(1250).toLocaleString()} · Average ${(416.67).toLocaleString()} · Count 4`);
  });
  it('counts text alone', () => {
    expect(selectionStats([[t('a'), t('b'), empty]])).toBe('Count 2');
  });
  it('says nothing for one cell or empty cells', () => {
    expect(selectionStats([[n(5)]])).toBeNull();
    expect(selectionStats([[empty, empty]])).toBeNull();
  });
});
