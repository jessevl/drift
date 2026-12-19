/**
 * @file reorder.test.ts
 * @description Tests where a dragged task lands: before or after the row it is dropped on.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { reorderedIds, rowDropPosition } from './reorder';

describe('reorderedIds', () => {
  const ids = ['a', 'b', 'c', 'd'];

  it('moves a task before or after another', () => {
    expect(reorderedIds(ids, 'd', 'b', 'before')).toEqual(['a', 'd', 'b', 'c']);
    expect(reorderedIds(ids, 'a', 'c', 'after')).toEqual(['b', 'c', 'a', 'd']);
    expect(reorderedIds(ids, 'a', 'd', 'after')).toEqual(['b', 'c', 'd', 'a']);
  });

  it('leaves the order alone for unknown ids or a drop on itself', () => {
    expect(reorderedIds(ids, 'a', 'a', 'after')).toEqual(ids);
    expect(reorderedIds(ids, 'x', 'b', 'before')).toEqual(ids);
    expect(reorderedIds(ids, 'a', 'x', 'before')).toEqual(ids);
  });
});

describe('rowDropPosition', () => {
  it('is before in the upper half and after in the lower half', () => {
    const row = document.createElement('li');
    row.getBoundingClientRect = () => ({ top: 100, height: 40, bottom: 140, left: 0, right: 0, width: 0, x: 0, y: 100, toJSON: () => ({}) });
    expect(rowDropPosition({ clientY: 110, currentTarget: row })).toBe('before');
    expect(rowDropPosition({ clientY: 130, currentTarget: row })).toBe('after');
  });
});
