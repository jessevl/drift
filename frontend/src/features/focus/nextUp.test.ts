/**
 * @file nextUp.test.ts
 * @description Tests the focus screen's "Next up": the first open due task that is not in focus, and its line (overdue or today with the time, and the length as an estimate).
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { Task } from '@/features/tasks/types';
import { formatMinutes } from '@/lib/taskTime';
import { nextUpAfter, nextUpMeta } from './nextUp';

const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, list: 'l', title: id, completed: false, dueDate: '2026-10-19', ...extra });

describe('nextUpAfter', () => {
  it('skips the task in focus and finished ones', () => {
    const due = [task('a'), task('b', { completed: true }), task('c'), task('d')];
    expect(nextUpAfter(due, 'a')?.id).toBe('c');
    expect(nextUpAfter(due, null)?.id).toBe('a');
    expect(nextUpAfter(due, 'x')?.id).toBe('a');
  });

  it('is nothing when the focused task is the only one', () => {
    expect(nextUpAfter([task('a')], 'a')).toBeUndefined();
    expect(nextUpAfter([], null)).toBeUndefined();
  });
});

describe('nextUpMeta', () => {
  it('says overdue, today or today with the time, then the estimate', () => {
    expect(nextUpMeta(task('a', { dueDate: '2026-10-15', durationMinutes: 10 }), '2026-10-19', formatMinutes)).toBe('Overdue · 10m estimate');
    expect(nextUpMeta(task('a'), '2026-10-19', formatMinutes)).toBe('Today');
    expect(nextUpMeta(task('a', { dueTime: 630, durationMinutes: 90 }), '2026-10-19', formatMinutes)).toBe('Today 10:30 · 1h 30m estimate');
  });
});
