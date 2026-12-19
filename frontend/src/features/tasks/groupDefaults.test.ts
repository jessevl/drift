/**
 * @file groupDefaults.test.ts
 * @description Tests what a task added to a group starts with.
 * Used by: Vitest.
 */
import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { NO_SECTION, NO_TAG } from '@/stores/selectors/tasks';
import { groupCreateDefaults } from './groupDefaults';

const today = dayjs('2026-10-09');

describe('groupCreateDefaults', () => {
  it('gives a day section of Upcoming its date, and Next week the Monday after the days', () => {
    expect(groupCreateDefaults('day:2026-10-10', 'date', today, true)).toEqual({ dueDate: '2026-10-10' });
    expect(groupCreateDefaults('nextWeek', 'date', today, true)).toEqual({ dueDate: '2026-10-12' });
  });

  it('gives the date of a date group, nothing for "not planned"', () => {
    expect(groupCreateDefaults('today', 'date', today)).toEqual({ dueDate: '2026-10-09' });
    expect(groupCreateDefaults('tomorrow', 'date', today)).toEqual({ dueDate: '2026-10-10' });
    expect(groupCreateDefaults('notPlanned', 'date', today)).toEqual({});
  });

  it('gives the priority, list, section and tag of the group', () => {
    expect(groupCreateDefaults('high', 'priority', today)).toEqual({ priority: 'High' });
    expect(groupCreateDefaults('none', 'priority', today)).toEqual({});
    expect(groupCreateDefaults('work', 'list', today)).toEqual({ list: 'work' });
    expect(groupCreateDefaults('s1', 'section', today)).toEqual({ sectionId: 's1' });
    expect(groupCreateDefaults(NO_SECTION, 'section', today)).toEqual({});
    expect(groupCreateDefaults('home', 'tag', today)).toEqual({ tag: 'home' });
    expect(groupCreateDefaults(NO_TAG, 'tag', today)).toEqual({});
    expect(groupCreateDefaults('all', 'none', today)).toEqual({});
  });
});
