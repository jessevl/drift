/**
 * @file plantWatering.test.ts
 * @description Tests the wall plant's thirst (fresh for two days, drooping from the third, at its thirstiest by the sixth, never more) and the day it was watered on this device: kept, started as today the first time, and today when storage is blocked or holds something else.
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readWateredOn, thirstOf, writeWateredOn } from './plantWatering';

describe('thirstOf', () => {
  it('is fresh for two days, droops from the third and is at its thirstiest by the sixth', () => {
    const after = (days: number) => thirstOf('2026-11-01', `2026-11-${String(1 + days).padStart(2, '0')}`);
    expect([0, 1, 2].map(after)).toEqual([0, 0, 0]);
    expect(after(3)).toBeCloseTo(0.25);
    expect(after(5)).toBeCloseTo(0.75);
    expect(after(6)).toBe(1);
    expect(after(20)).toBe(1);
  });

  it('counts across months and is fresh when the day watered is ahead of today', () => {
    expect(thirstOf('2026-10-30', '2026-11-05')).toBe(1);
    expect(thirstOf('2026-11-03', '2026-11-01')).toBe(0);
  });
});

describe('the day it was watered', () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('starts as today the first time, and keeps the day it was watered', () => {
    expect(readWateredOn('2026-11-01')).toBe('2026-11-01');
    expect(readWateredOn('2026-11-04')).toBe('2026-11-01');
    writeWateredOn('2026-11-04');
    expect(readWateredOn('2026-11-09')).toBe('2026-11-04');
  });

  it('starts again from today when storage holds something else or is blocked', () => {
    localStorage.setItem('drift-plant-watered', 'yesterday');
    expect(readWateredOn('2026-11-01')).toBe('2026-11-01');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readWateredOn('2026-11-02')).toBe('2026-11-02');
    expect(() => writeWateredOn('2026-11-02')).not.toThrow();
  });
});
