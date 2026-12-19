/**
 * @file hintSummary.test.ts
 * @description Tests the status line's text for listings and for an open item.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { hintSummary } from './hintSummary';

describe('hintSummary', () => {
  it('shows only the item\'s own size on an open item', () => {
    expect(hintSummary({ itemSize: 2048, count: 99, hasMore: false, size: 10_000_000 })).toBe('2.0 KB');
  });
  it('shows the count and size of a listing', () => {
    expect(hintSummary({ itemSize: null, count: 1, hasMore: false, size: 0 })).toMatch(/^1 item · /);
    expect(hintSummary({ itemSize: null, count: 20, hasMore: true, size: 0 })).toMatch(/^20\+ items · /);
  });
});
