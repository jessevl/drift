/**
 * @file videoClock.test.ts
 * @description Tests the clock text of a video's length.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { clockOf } from './videoClock';

describe('clockOf', () => {
  it('reads minutes and seconds, and hours when there are any', () => {
    expect(clockOf({ duration: 38 })).toBe('0:38');
    expect(clockOf({ duration: 62.4 })).toBe('1:02');
    expect(clockOf({ duration: 3729 })).toBe('1:02:09');
  });

  it('is null without a usable duration', () => {
    expect(clockOf(null)).toBeNull();
    expect(clockOf({})).toBeNull();
    expect(clockOf({ duration: 0 })).toBeNull();
    expect(clockOf({ duration: 'long' })).toBeNull();
  });
});
