/**
 * @file repeatLabel.test.ts
 * @description Tests the short repeat label and the tags shown on a row.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { repeatLabel, visibleTags } from './repeatLabel';

describe('repeatLabel', () => {
  it('names the presets in one word', () => {
    expect(repeatLabel({ type: 'daily', interval: 1, endType: 'never', anchorDate: '2026-10-09' })).toBe('Daily');
    expect(repeatLabel({ type: 'weekly', interval: 1, weekDays: [1, 2, 3, 4, 5], endType: 'never', anchorDate: '2026-10-09' })).toBe('Weekdays');
    expect(repeatLabel({ type: 'weekly', interval: 2, endType: 'never', anchorDate: '2026-10-09' })).toBe('Every 2 weeks on Fri');
    expect(repeatLabel({ type: 'weekly', interval: 1, endType: 'never', anchorDate: '2026-12-08' })).toBe('Weekly on Tue');
  });

  it('leaves the end condition out', () => {
    expect(repeatLabel({ type: 'daily', interval: 1, endType: 'count', endCount: 5, anchorDate: '2026-10-09' })).toBe('Daily');
  });
});

describe('visibleTags', () => {
  it('shows the first tags and counts the rest', () => {
    expect(visibleTags('a, b, c', 2)).toEqual({ shown: ['a', 'b'], more: 1 });
    expect(visibleTags(undefined, 2)).toEqual({ shown: [], more: 0 });
  });

  it('shows the same tag once, in any case', () => {
    expect(visibleTags('finance, finance, Finance, books', 2)).toEqual({ shown: ['finance', 'books'], more: 0 });
  });
});
