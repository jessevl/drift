/**
 * @file groupNames.test.ts
 * @description Tests what a task group already says, so its rows leave it out: the day of a day group, the list of a list group, and nothing for a span of days or another grouping.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { dayGroupKey } from '@/lib/dateGroups';
import { groupNames } from './groupNames';

describe('groupNames', () => {
  it('names the day of Today, Tomorrow and a day of Upcoming', () => {
    expect(groupNames('date', 'today')).toEqual({ day: true, list: false });
    expect(groupNames('date', 'tomorrow').day).toBe(true);
    expect(groupNames('date', dayGroupKey('2026-12-15')).day).toBe(true);
  });

  it('does not name a day for a span of days (Overdue, This week, Later)', () => {
    for (const key of ['overdue', 'thisWeek', 'later', 'notPlanned']) expect(groupNames('date', key).day).toBe(false);
  });

  it('names the list of a list group, and nothing for other groupings', () => {
    expect(groupNames('list', 'abc')).toEqual({ day: false, list: true });
    expect(groupNames('priority', 'High')).toEqual({ day: false, list: false });
  });
});
