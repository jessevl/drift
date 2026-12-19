/**
 * @file pageOrder.test.ts
 * @description Tests the page order helper: writing one value into a gap, stepping past the ends, renumbering when there is no gap, and moves that change nothing.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { ORDER_STEP, reorderSiblings, stepTarget } from './pageOrder';

const orders = (map: Record<string, number>) => (id: string) => map[id] ?? 0;

describe('reorderSiblings', () => {
  it('with the default order for all, writes only the moved page and the siblings it pushed past, never the ones in place', () => {
    expect(reorderSiblings(['a', 'b', 'c'], orders({}), 'c', 'a', 'after')).toEqual([
      { id: 'c', order: ORDER_STEP },
      { id: 'b', order: 2 * ORDER_STEP },
    ]);
    expect(reorderSiblings(['a', 'b', 'c', 'd'], orders({}), 'b', 'c', 'after').map((c) => c.id)).toEqual(['b', 'd']);
  });

  it('with all orders at the default, moving the last page up one place writes only it and the one it passed', () => {
    expect(reorderSiblings(['a', 'b', 'c'], orders({}), 'c', 'b', 'before')).toEqual([
      { id: 'c', order: ORDER_STEP },
      { id: 'b', order: 2 * ORDER_STEP },
    ]);
  });

  it('puts a page first with one write when the others share the default order', () => {
    expect(reorderSiblings(['a', 'b', 'c'], orders({}), 'c', 'a', 'before')).toEqual([{ id: 'c', order: -ORDER_STEP }]);
  });

  it('writes only the moved page when there is a gap between its new neighbours', () => {
    const o = orders({ a: 1024, b: 2048, c: 3072 });
    expect(reorderSiblings(['a', 'b', 'c'], o, 'c', 'a', 'after')).toEqual([{ id: 'c', order: 1536 }]);
  });

  it('steps past either end', () => {
    const o = orders({ a: 1024, b: 2048 });
    expect(reorderSiblings(['a', 'b'], o, 'a', 'b', 'after')).toEqual([{ id: 'a', order: 2048 + ORDER_STEP }]);
    expect(reorderSiblings(['a', 'b'], o, 'b', 'a', 'before')).toEqual([{ id: 'b', order: 1024 - ORDER_STEP }]);
  });

  it('renumbers when the neighbours leave no room, returning only the changed ones', () => {
    const o = orders({ a: 1024, b: 1025, c: 5000 });
    expect(reorderSiblings(['a', 'b', 'c'], o, 'c', 'b', 'before')).toEqual([
      { id: 'c', order: 2048 },
      { id: 'b', order: 3072 },
    ]);
  });

  it('changes nothing for a move that leaves the list as it is, or for unknown ids', () => {
    const o = orders({ a: 1024, b: 2048 });
    expect(reorderSiblings(['a', 'b'], o, 'a', 'b', 'before')).toEqual([]);
    expect(reorderSiblings(['a', 'b'], o, 'a', 'a', 'after')).toEqual([]);
    expect(reorderSiblings(['a', 'b'], o, 'x', 'a', 'after')).toEqual([]);
  });
});

describe('stepTarget', () => {
  it('puts a page beside its neighbour, and stops at the ends', () => {
    expect(stepTarget(['a', 'b', 'c'], 'b', 'up')).toEqual({ targetId: 'a', position: 'before' });
    expect(stepTarget(['a', 'b', 'c'], 'b', 'down')).toEqual({ targetId: 'c', position: 'after' });
    expect(stepTarget(['a', 'b'], 'a', 'up')).toBeNull();
    expect(stepTarget(['a', 'b'], 'b', 'down')).toBeNull();
  });
});
