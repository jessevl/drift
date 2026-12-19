/**
 * @file treeModel.test.ts
 * @description The tree of a window the server read in tree order: rows keep the server's order, depths are capped at the depth the grid draws, collapsed rows are marked, and a row without a place reads as a top-level leaf.
 */
import { describe, expect, it } from 'vitest';
import type { BaseRow } from '@/items/bases/types';
import { MAX_TREE_DEPTH, windowTree } from './treeModel';

const row = (id: string, parentRow = ''): BaseRow => ({ id, parentRow }) as BaseRow;

describe('windowTree', () => {
  it('takes the depths and sub-row flags of the server', () => {
    const rows = [row('a'), row('a1', 'a'), row('deep', 'a1'), row('b'), row('lost', 'x')];
    const t = windowTree(rows, { a: { depth: 0, hasChildren: true }, a1: { depth: 1, hasChildren: true }, deep: { depth: 9, hasChildren: false }, b: { depth: 0, hasChildren: true } }, new Set(['b']));
    expect(t.rows.map((r) => r.id)).toEqual(['a', 'a1', 'deep', 'b', 'lost']);
    expect(t.info.get('a1')).toEqual({ depth: 1, hasChildren: true, collapsed: false });
    expect(t.info.get('deep')?.depth).toBe(MAX_TREE_DEPTH);
    expect(t.info.get('b')).toEqual({ depth: 0, hasChildren: true, collapsed: true });
    expect(t.info.get('lost')).toEqual({ depth: 0, hasChildren: false, collapsed: false });
  });
});
