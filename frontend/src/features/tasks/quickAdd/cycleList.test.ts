/**
 * @file cycleList.test.ts
 * @description Tests the Tab cycle over the task lists: forward, backward, wrapping, an unknown start and no lists.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { cycleListId } from './cycleList';

describe('cycleListId', () => {
  const ids = ['a', 'b', 'c'];
  it('moves forward and wraps', () => {
    expect(cycleListId(ids, 'a', false)).toBe('b');
    expect(cycleListId(ids, 'c', false)).toBe('a');
  });
  it('moves backward and wraps', () => {
    expect(cycleListId(ids, 'b', true)).toBe('a');
    expect(cycleListId(ids, 'a', true)).toBe('c');
  });
  it('starts at the first or last when the current list is unknown', () => {
    expect(cycleListId(ids, undefined, false)).toBe('a');
    expect(cycleListId(ids, 'zzz', true)).toBe('c');
  });
  it('returns nothing without lists', () => {
    expect(cycleListId([], 'a', false)).toBeUndefined();
  });
});
