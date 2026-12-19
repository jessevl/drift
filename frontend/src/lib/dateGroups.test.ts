/**
 * @file dateGroups.test.ts
 * @description Tests the task date groups with weeks that run Monday to Sunday: the This week and Next week buckets, the dates a drop on a group writes, Upcoming's day sections, and the shared week helpers.
 * Used by: Vitest.
 */
import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { categorizeDateGroup, categorizeUpcomingGroup, dateGroupToDate, getDateGroupSubtitle, upcomingDays } from './dateGroups';
import { mondayOf, sundayOf } from './dateUtils';

// Wednesday 21 October 2026.
const wednesday = dayjs('2026-10-21');
const sunday = dayjs('2026-10-25');

describe('week helpers', () => {
  it('start the week on Monday and end it on Sunday, whatever day it is', () => {
    expect(mondayOf(wednesday).format('YYYY-MM-DD')).toBe('2026-10-19');
    expect(sundayOf(wednesday).format('YYYY-MM-DD')).toBe('2026-10-25');
    expect(mondayOf(sunday).format('YYYY-MM-DD')).toBe('2026-10-19');
    expect(sundayOf(sunday).format('YYYY-MM-DD')).toBe('2026-10-25');
    expect(mondayOf(dayjs('2026-10-26')).format('YYYY-MM-DD')).toBe('2026-10-26');
  });
});

describe('categorizeDateGroup', () => {
  it('puts Thursday to Sunday in This week and the next Monday to Sunday in Next week', () => {
    const group = (iso: string) => categorizeDateGroup(iso, wednesday);
    expect(group('2026-10-21')).toBe('today');
    expect(group('2026-10-22')).toBe('tomorrow');
    expect(group('2026-10-23')).toBe('thisWeek');
    expect(group('2026-10-25')).toBe('thisWeek');
    expect(group('2026-10-26')).toBe('nextWeek');
    expect(group('2026-11-01')).toBe('nextWeek');
    expect(group('2026-11-02')).toBe('later');
    expect(group('2026-10-20')).toBe('overdue');
  });

  it('puts the days after a Sunday into Next week from the Tuesday on', () => {
    expect(categorizeDateGroup('2026-10-26', sunday)).toBe('tomorrow');
    expect(categorizeDateGroup('2026-10-27', sunday)).toBe('nextWeek');
    expect(categorizeDateGroup('2026-11-02', sunday)).toBe('later');
  });
});

describe('dates a drop writes', () => {
  it('This week is its Sunday and Next week is the coming Monday', () => {
    expect(dateGroupToDate('thisWeek', wednesday)).toBe('2026-10-25');
    expect(dateGroupToDate('nextWeek', wednesday)).toBe('2026-10-26');
    expect(dateGroupToDate('later', wednesday)).toBe('2026-11-04');
    expect(dateGroupToDate('notPlanned', wednesday)).toBeUndefined();
  });

  it('say the same Monday-to-Sunday range in the subtitles', () => {
    expect(getDateGroupSubtitle('thisWeek', wednesday)).toBe('23 October - 25 October');
    expect(getDateGroupSubtitle('nextWeek', wednesday)).toBe('26 October - 1 November');
  });
});

describe('Upcoming', () => {
  it('gives a section to every day from tomorrow to Sunday, empty ones included', () => {
    expect(upcomingDays(wednesday)).toEqual({ days: ['2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25'], nextWeek: true });
    expect(categorizeUpcomingGroup('2026-10-24', wednesday)).toBe('day:2026-10-24');
    expect(categorizeUpcomingGroup('2026-10-26', wednesday)).toBe('nextWeek');
  });

  it('gives the whole coming week day sections on a Sunday', () => {
    const { days, nextWeek } = upcomingDays(sunday);
    expect(days).toHaveLength(7);
    expect(days[0]).toBe('2026-10-26');
    expect(days[6]).toBe('2026-11-01');
    expect(nextWeek).toBe(false);
  });
});
