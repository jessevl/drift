/**
 * @file upcomingDay.test.ts
 * @description Tests the `?day` validator of the tasks route.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { parseTasksSearch } from './upcomingDay';

describe('parseTasksSearch', () => {
  it('keeps a real date', () => {
    expect(parseTasksSearch({ day: '2026-10-16' })).toEqual({ day: '2026-10-16' });
  });
  it('keeps a saved view id', () => {
    expect(parseTasksSearch({ view: 'sv_abc123_x9' })).toEqual({ view: 'sv_abc123_x9' });
    expect(parseTasksSearch({ view: '../etc' })).toEqual({});
  });
  it('drops anything else', () => {
    expect(parseTasksSearch({ day: '2026-13-40' })).toEqual({});
    expect(parseTasksSearch({ day: 'friday' })).toEqual({});
    expect(parseTasksSearch({ day: 20261016 })).toEqual({});
    expect(parseTasksSearch({})).toEqual({});
  });
});
