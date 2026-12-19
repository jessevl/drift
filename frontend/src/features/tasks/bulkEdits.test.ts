/**
 * @file bulkEdits.test.ts
 * @description Tests the quick days (weekend, next Monday), the bulk toast text and tag switching.
 * Used by: Vitest.
 */
import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { dueMessage, quickDay, withTag } from './bulkEdits';

describe('quickDay', () => {
  const wed = dayjs('2026-12-09');
  it('finds today, tomorrow, the coming Saturday and the coming Monday', () => {
    expect(quickDay('today', wed)).toBe('2026-12-09');
    expect(quickDay('tomorrow', wed)).toBe('2026-12-10');
    expect(quickDay('weekend', wed)).toBe('2026-12-12');
    expect(quickDay('nextWeek', wed)).toBe('2026-12-14');
  });
  it('never says today for the weekend or next week', () => {
    expect(quickDay('nextWeek', dayjs('2026-12-14'))).toBe('2026-12-21');
    expect(quickDay('weekend', dayjs('2026-12-12'))).toBe('2026-12-19');
    expect(quickDay('nextWeek', dayjs('2026-12-13'))).toBe('2026-12-14');
  });
});

describe('dueMessage', () => {
  it('names the day', () => {
    const now = dayjs('2026-12-09');
    expect(dueMessage(['a', 'b', 'c'], '2026-12-09', now)).toBe('3 tasks due today');
    expect(dueMessage(['a'], '2026-12-14', now)).toBe('Task due Mon 14 Dec');
  });
});

describe('withTag', () => {
  it('adds and removes a tag', () => {
    expect(withTag('a, b', 'c', true)).toBe('a, b, c');
    expect(withTag('a, b', 'a', false)).toBe('b');
    expect(withTag('a', 'a', false)).toBeUndefined();
  });
});
