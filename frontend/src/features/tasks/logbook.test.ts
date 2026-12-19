/**
 * @file logbook.test.ts
 * @description Tests the weekly numbers and the Logbook grouping.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { logbookDayLabel, logbookDays, slippedTasks, weekSummary } from './logbook';
import type { Task } from './types';

// 2026-10-14 is a Wednesday; the week starts Monday 2026-10-12.
const TODAY = '2026-10-14';
const task = (id: string, extra: Partial<Task>): Task => ({ id, list: 'l', title: id, completed: false, ...extra });
const done = (id: string, at: string) => task(id, { completed: true, completedAt: `${at}T10:00:00` });

describe('weekSummary', () => {
  it('counts what was done since Monday and what slipped from this week', () => {
    const tasks = [done('a', '2026-10-12'), done('b', '2026-10-14'), done('old', '2026-10-11'), task('slip', { dueDate: '2026-10-12' }), task('today', { dueDate: TODAY }), task('last-week', { dueDate: '2026-10-09' })];
    expect(weekSummary(tasks, TODAY)).toEqual({ done: 2, slipped: 1 });
  });
});

describe('logbookDays', () => {
  it('groups completed tasks by day, newest first, within the window', () => {
    const tasks = [done('a', '2026-10-14'), done('b', '2026-10-13'), done('c', '2026-10-14'), done('far', '2026-09-01'), task('open', {})];
    const days = logbookDays(tasks, TODAY, 14);
    expect(days.map((d) => [d.day, d.tasks.length])).toEqual([['2026-10-14', 2], ['2026-10-13', 1]]);
  });
  it('names the days', () => {
    expect(logbookDayLabel(TODAY, TODAY)).toBe('Today');
    expect(logbookDayLabel('2026-10-13', TODAY)).toBe('Yesterday');
    expect(logbookDayLabel('2026-10-09', TODAY)).toBe('Fri 9 Oct');
  });
});

describe('slippedTasks', () => {
  it('lists the open tasks due on a passed day of this week, the ones weekSummary counts as slipped', () => {
    const tasks = [
      { id: 'a', completed: false, dueDate: '2026-12-07' },
      { id: 'b', completed: false, dueDate: '2026-12-10' },
      { id: 'c', completed: true, dueDate: '2026-12-08' },
      { id: 'd', completed: false, dueDate: '2026-12-04' },
      { id: 'e', completed: false },
    ];
    expect(slippedTasks(tasks, '2026-12-10').map((t) => t.id)).toEqual(['a']);
    expect(weekSummary(tasks.map((t) => ({ ...t, completedAt: undefined })), '2026-12-10').slipped).toBe(1);
  });
});
