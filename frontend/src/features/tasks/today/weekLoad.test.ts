/**
 * @file weekLoad.test.ts
 * @description Tests the week strip's numbers: the Monday-to-Sunday week, the load per day, the dot cap, and the tasks completed today.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { completedOn, MAX_LOAD_DOTS, weekLoad } from './weekLoad';

// 2026-10-15 is a Thursday.
const due = (dueDate: string, completed = false) => ({ dueDate, completed });

describe('weekLoad', () => {
  it('runs Monday to Sunday and marks past, today and future', () => {
    const week = weekLoad([], '2026-10-15');
    expect(week.map((d) => d.iso)).toEqual(['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18']);
    expect(week.map((d) => d.kind)).toEqual(['past', 'past', 'past', 'today', 'future', 'future', 'future']);
    expect(week[0]).toMatchObject({ dow: 'Mon', date: 12 });
  });

  it('starts the week on the Monday before a Sunday', () => {
    expect(weekLoad([], '2026-10-18')[0]?.iso).toBe('2026-10-12');
  });

  it('counts open tasks per day and ignores done or undated ones', () => {
    const week = weekLoad([due('2026-10-13'), due('2026-10-13'), due('2026-10-15'), due('2026-10-15', true), { completed: false }], '2026-10-15');
    expect(week.map((d) => d.load)).toEqual([0, 2, 0, 1, 0, 0, 0]);
  });

  it('caps the dots but keeps the load', () => {
    const many = Array.from({ length: 9 }, () => due('2026-10-16'));
    expect(weekLoad(many, '2026-10-15')[4]).toMatchObject({ load: 9, dots: MAX_LOAD_DOTS });
  });
});

describe('completedOn', () => {
  const task = (id: string, completedAt: string | undefined): Task => ({ id, list: 'l', title: id, completed: completedAt !== undefined, ...(completedAt ? { completedAt } : {}) });
  it('keeps the tasks completed on that local day, newest first', () => {
    const tasks = [task('a', '2026-10-15T08:00:00'), task('b', '2026-10-14T23:00:00'), task('c', '2026-10-15T11:00:00'), task('d', undefined)];
    expect(completedOn(tasks, '2026-10-15').map((t) => t.id)).toEqual(['c', 'a']);
  });
});
