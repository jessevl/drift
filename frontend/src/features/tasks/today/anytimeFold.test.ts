/**
 * @vitest-environment jsdom
 * @file anytimeFold.test.ts
 * @description The phone's folded Anytime list: five rows and a count of the rest, all rows when one would hide, and the open choice held for its day only.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { anytimeOpenOn, foldedRows, openAnytimeOn } from './anytimeFold';

afterEach(() => localStorage.clear());

describe('foldedRows', () => {
  const rows = Array.from({ length: 47 }, (_, i) => i);
  it('shows five and counts the rest when folding', () => {
    expect(foldedRows(rows, true)).toEqual({ shown: [0, 1, 2, 3, 4], hidden: 42 });
  });
  it('shows everything on a desktop, and when only one would hide', () => {
    expect(foldedRows(rows, false)).toEqual({ shown: rows, hidden: 0 });
    expect(foldedRows(rows.slice(0, 6), true)).toEqual({ shown: rows.slice(0, 6), hidden: 0 });
  });
});

describe('the open choice', () => {
  it('holds for the day it was made', () => {
    expect(anytimeOpenOn('2026-12-12')).toBe(false);
    openAnytimeOn('2026-12-12');
    expect(anytimeOpenOn('2026-12-12')).toBe(true);
    expect(anytimeOpenOn('2026-12-13')).toBe(false);
  });
});
