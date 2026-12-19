/**
 * @file selectionSummary.test.ts
 * @description Tests the status text of selected table cells: count, sum and average of the numeric ones, nothing for one cell.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { selectionSummary } from './selectionSummary';

describe('selectionSummary', () => {
  it('says nothing for fewer than two cells', () => {
    expect(selectionSummary([])).toBe('');
    expect(selectionSummary(['12'])).toBe('');
  });

  it('counts text cells without a sum', () => {
    expect(selectionSummary(['Figs', 'Apples', ''])).toBe('3 cells selected');
  });

  it('adds the sum and average of the numeric cells and skips the others', () => {
    expect(selectionSummary(['Qty', '10', '20', '30'])).toBe('4 cells selected · Sum 60 · Average 20');
    expect(selectionSummary(['1.5', '2'])).toBe('2 cells selected · Sum 3.5 · Average 1.75');
  });
});
