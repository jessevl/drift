/**
 * @file order.test.ts
 * @description Order keys: between and after always find room, appends stay short, and the results match the Go implementation's vectors.
 */
import { describe, expect, it } from 'vitest';
import { orderAfter, orderBetween, orderBetweenNeighbours } from './order';

describe('order keys', () => {
  it('matches the server for appends', () => {
    expect(orderAfter('')).toBe('V00000');
    expect(orderAfter('V00000')).toBe('V00001');
    expect(orderAfter('V0000z')).toBe('V00010');
    expect(orderAfter('V')).toBe('W');
    expect(orderAfter('z')).toBe('z1');
    expect(orderAfter('zzzzzz')).toBe('zzzzzzV');
  });

  it('keeps appended keys short', () => {
    let key = '';
    for (let i = 0; i < 5000; i++) key = orderAfter(key);
    expect(key.length).toBeLessThanOrEqual(6);
  });

  it('inserts between any two neighbours in order', () => {
    // A deterministic shuffle of insert positions.
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const keys: string[] = [];
    for (let i = 0; i < 600; i++) {
      const pos = keys.length === 0 ? 0 : rand(keys.length + 1);
      const key = orderBetweenNeighbours(keys[pos - 1], keys[pos]);
      if (pos > 0) expect(key > (keys[pos - 1] ?? '')).toBe(true);
      if (pos < keys.length) expect(key < (keys[pos] ?? '')).toBe(true);
      // A key made between two others never ends in 0, which would leave no room before it. (Appended keys count up and may.)
      if (pos > 0 && pos < keys.length) expect(key.endsWith('0')).toBe(false);
      keys.splice(pos, 0, key);
    }
    expect([...keys].sort()).toEqual(keys);
  });

  it('reports no room between a key and itself followed by zeros', () => {
    expect(orderBetween('V1', 'V10')).toBe('');
    expect(orderBetween('', 'V5')).not.toBe('');
  });
});
