/**
 * @file versionWords.test.ts
 * @description Tests the words for a version in a sentence: the exact stamp and how a restore names a labelled or timed version.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { describeRestoredVersion, versionStamp } from './versionWords';

describe('versionWords', () => {
  it('stamps a time with the date', () => {
    expect(versionStamp(new Date(2026, 9, 12, 14, 2).toISOString())).toBe('12 Oct, 14:02');
    expect(versionStamp('not a date')).toBe('');
  });

  it('names a labelled version in quotes and a timed one by its date', () => {
    expect(describeRestoredVersion('Before review')).toBe('“Before review”');
    expect(describeRestoredVersion('2026-10-12 14:02:00.000Z')).toMatch(/^the version from 12 Oct, \d\d:\d\d$/);
    expect(describeRestoredVersion('')).toBe('an earlier version');
  });
});
