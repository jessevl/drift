/**
 * @file kpi.test.ts
 * @description KPI tile math: the delta words, the sparkline path and the trend taken from the groups.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { deltaOf, sparkPath, trendValues } from './kpi';

describe('deltaOf', () => {
  it('writes a rise with a plus and a fall with a real minus sign', () => {
    expect(deltaOf(1666, 1597.55)).toEqual({ text: '+4.3%', direction: 'up' });
    expect(deltaOf(216, 245)).toEqual({ text: '−11.8%', direction: 'down' });
    expect(deltaOf(3, 2)).toEqual({ text: '+50%', direction: 'up' });
  });

  it('reads no change as 0% and a zero start as having no previous value', () => {
    expect(deltaOf(5, 5)).toEqual({ text: '0%', direction: 'same' });
    expect(deltaOf(5, 0)).toEqual({ text: 'no previous value', direction: 'up' });
    expect(deltaOf(0, 0)).toEqual({ text: '0%', direction: 'same' });
  });

  it('measures a fall against the size of the previous value, also when it was negative', () => {
    expect(deltaOf(-50, -100).direction).toBe('up');
    expect(deltaOf(-150, -100)).toEqual({ text: '−50%', direction: 'down' });
  });
});

describe('sparkPath', () => {
  it('runs from the left edge to the right edge, the highest value at the top', () => {
    expect(sparkPath([0, 10], 100, 20, 0)).toBe('M0,20 L100,0');
    expect(sparkPath([0, 5, 10], 100, 20, 0)).toBe('M0,20 L50,10 L100,0');
  });

  it('keeps a margin inside the box', () => {
    expect(sparkPath([0, 10], 100, 20, 2)).toBe('M2,18 L98,2');
  });

  it('draws a flat series across the middle and nothing for fewer than two values', () => {
    expect(sparkPath([4, 4, 4], 100, 20, 0)).toBe('M0,10 L50,10 L100,10');
    expect(sparkPath([4], 100, 20)).toBe('');
    expect(sparkPath([], 100, 20)).toBe('');
  });
});

describe('trendValues', () => {
  it('takes the last periods, empty values as zero', () => {
    const groups = Array.from({ length: 10 }, (_, i) => ({ values: [i === 9 ? null : i] }));
    expect(trendValues(groups, 3)).toEqual([7, 8, 0]);
    expect(trendValues(groups)).toHaveLength(8);
  });
});
