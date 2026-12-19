/**
 * @file folding.test.ts
 * @description Which blocks a closed toggle hides, and where Tab may nest a block.
 */
import { describe, expect, it } from 'vitest';
import { canNestUnder, hiddenBlockIds, type FoldBlock } from './folding';

const b = (id: string, type: string, depth = 0): FoldBlock => ({ id, type, depth });

describe('hiddenBlockIds', () => {
  const blocks = [b('t1', 'Toggle'), b('a', 'Paragraph', 1), b('l', 'BulletedList', 2), b('p', 'Paragraph'), b('t2', 'Toggle'), b('c', 'Paragraph', 1)];

  it('hides nothing while every toggle is open', () => {
    expect(hiddenBlockIds(blocks, () => true).size).toBe(0);
  });
  it('hides the deeper blocks after a closed toggle, up to the next block at its depth', () => {
    expect([...hiddenBlockIds(blocks, (id) => id !== 't1')]).toEqual(['a', 'l']);
  });
  it('hides each closed toggle`s own body only', () => {
    expect([...hiddenBlockIds(blocks, () => false)]).toEqual(['a', 'l', 'c']);
  });
  it('hides a toggle inside a closed one whatever its own state', () => {
    const nested = [b('o', 'Toggle'), b('i', 'Toggle', 1), b('x', 'Paragraph', 2)];
    expect([...hiddenBlockIds(nested, (id) => id === 'i')]).toEqual(['i', 'x']);
  });
  it('an empty toggle hides nothing', () => {
    expect(hiddenBlockIds([b('t', 'Toggle'), b('p', 'Paragraph')], () => false).size).toBe(0);
  });
});

describe('canNestUnder', () => {
  it('lets a block go into the toggle above it, and one level deeper than the body above it', () => {
    expect(canNestUnder(b('t', 'Toggle'), 0)).toBe(true);
    expect(canNestUnder(b('t', 'Toggle', 1), 1)).toBe(true);
    expect(canNestUnder(b('t', 'Toggle'), 1)).toBe(false);
    expect(canNestUnder(b('p', 'Paragraph', 1), 0)).toBe(true);
  });
  it('does not nest under ordinary blocks at the same depth, or with nothing above', () => {
    expect(canNestUnder(b('p', 'Paragraph'), 0)).toBe(false);
    expect(canNestUnder(undefined, 0)).toBe(false);
  });
});
