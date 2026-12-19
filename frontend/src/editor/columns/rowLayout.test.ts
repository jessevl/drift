/**
 * @file rowLayout.test.ts
 * @description The column layout's changes: a block put beside another (a new group, a new column in a
 * group, the MAX_COLUMNS limit), new widths, and the layout following the blocks an edit added, removed or replaced.
 */
import { describe, expect, it } from 'vitest';
import { copyMeta, inSameGroup, placeBeside, trackBlockIds, withColumnWidths, type ColumnsMetadata } from './rowLayout';

const two = (): ColumnsMetadata => ({
  blocks: { a: { groupId: 'g', columnIndex: 0, orderInColumn: 0 }, b: { groupId: 'g', columnIndex: 1, orderInColumn: 0 } },
  groups: { g: { columnCount: 2, columnWidths: [0.5, 0.5] } },
});

describe('placeBeside', () => {
  it('makes a new group of two halves beside a block in no group', () => {
    const meta: ColumnsMetadata = { blocks: {}, groups: {} };
    expect(placeBeside(meta, 'x', 't', 'left', 'cg-new')).toBe(true);
    expect(meta).toEqual({
      blocks: { x: { groupId: 'cg-new', columnIndex: 0, orderInColumn: 0 }, t: { groupId: 'cg-new', columnIndex: 1, orderInColumn: 0 } },
      groups: { 'cg-new': { columnCount: 2, columnWidths: [0.5, 0.5] } },
    });
  });

  it('adds a column beside a block in a group, shifting the columns after it and making all equal', () => {
    const meta = copyMeta(two());
    expect(placeBeside(meta, 'x', 'a', 'right')).toBe(true);
    expect(meta.blocks.x).toEqual({ groupId: 'g', columnIndex: 1, orderInColumn: 0 });
    expect(meta.blocks.b?.columnIndex).toBe(2);
    expect(meta.groups.g).toEqual({ columnCount: 3, columnWidths: [0.3333, 0.3333, 0.3333] });
  });

  it('refuses a fifth column', () => {
    const meta: ColumnsMetadata = {
      blocks: Object.fromEntries(['a', 'b', 'c', 'd'].map((id, i) => [id, { groupId: 'g', columnIndex: i, orderInColumn: 0 }])),
      groups: { g: { columnCount: 4, columnWidths: [0.25, 0.25, 0.25, 0.25] } },
    };
    expect(placeBeside(meta, 'x', 'a', 'left')).toBe(false);
    expect(meta.blocks.x).toBeUndefined();
  });

  it('takes the block out of its own group first (which dissolves when one column is left)', () => {
    const meta = copyMeta(two());
    placeBeside(meta, 'b', 't', 'right', 'cg-2');
    expect(meta.groups.g).toBeUndefined();
    expect(meta.blocks.a).toBeUndefined();
    expect(meta.blocks.b?.groupId).toBe('cg-2');
  });

  it('tells blocks of one group apart from others', () => {
    expect(inSameGroup(two(), 'a', 'b')).toBe(true);
    expect(inSameGroup(two(), 'a', 'x')).toBe(false);
  });
});

describe('withColumnWidths', () => {
  it('sets the widths of a group, and ignores widths that do not fit', () => {
    expect(withColumnWidths(two(), 'g', [0.3, 0.7]).groups.g?.columnWidths).toEqual([0.3, 0.7]);
    const meta = two();
    expect(withColumnWidths(meta, 'g', [1])).toBe(meta);
    expect(withColumnWidths(meta, 'nope', [0.5, 0.5])).toBe(meta);
  });
});

describe('trackBlockIds', () => {
  const before = (order: string[]) => (id: string) => order[order.indexOf(id) - 1];

  it('returns the layout itself when the blocks did not change', () => {
    const meta = two();
    expect(trackBlockIds(meta, new Set(['a', 'b']), ['a', 'b'], before(['a', 'b']))).toBe(meta);
  });

  it('puts one new block in the column of the block before it', () => {
    const next = trackBlockIds(two(), new Set(['a', 'b']), ['a', 'n', 'b'], before(['a', 'n', 'b']));
    expect(next.blocks.n).toEqual({ groupId: 'g', columnIndex: 0, orderInColumn: 1 });
  });

  it('leaves a new block out when asked to, or when several came at once', () => {
    expect(trackBlockIds(two(), new Set(['a', 'b']), ['a', 'n', 'b'], before(['a', 'n', 'b']), true).blocks.n).toBeUndefined();
    expect(trackBlockIds(two(), new Set(['a', 'b']), ['a', 'n', 'm', 'b'], before(['a', 'n', 'm', 'b'])).blocks.n).toBeUndefined();
  });

  it('hands a replaced block its place, and takes a removed one out', () => {
    expect(trackBlockIds(two(), new Set(['a', 'b']), ['a', 'c'], before(['a', 'c'])).blocks.c).toEqual({ groupId: 'g', columnIndex: 1, orderInColumn: 0 });
    const removed = trackBlockIds(two(), new Set(['a', 'b', 'z']), ['a', 'z'], before(['a', 'z']));
    expect(removed).toEqual({ blocks: {}, groups: {} });
  });
});
