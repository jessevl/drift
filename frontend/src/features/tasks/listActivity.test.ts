/**
 * @file listActivity.test.ts
 * @description Tests who is counted in "Sam completed 3 today" and the sentence.
 * Used by: Vitest.
 */
import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import type { ActivityEntry } from '@/api/homeApi';
import { doneTodayBy, doneTodayText } from './listActivity';

const now = dayjs('2026-12-10T15:00:00');
const entry = (actor: string, action: string, created: string, steps?: string[]): ActivityEntry =>
  ({ id: Math.random().toString(), item: 'l', actor, actorName: actor === 'sam' ? 'Sam' : actor === 'eva' ? 'Eva' : 'Me', action, data: steps ? { count: 1, steps } : null, created }) as unknown as ActivityEntry;

describe('doneTodayBy', () => {
  it('counts what others completed today, not mine and not yesterday', () => {
    const done = doneTodayBy(
      [entry('sam', 'task_completed', '2026-12-10T09:00:00'), entry('sam', 'task_completed', '2026-12-10T10:00:00'), entry('sam', 'task_completed', '2026-12-09T10:00:00'), entry('me', 'task_completed', '2026-12-10T11:00:00'), entry('sam', 'task_created', '2026-12-10T12:00:00'), entry('eva', 'task_moved', '2026-12-10T12:00:00', ['task_moved', 'task_completed'])],
      'me',
      now,
    );
    expect(done).toEqual([
      { id: 'sam', name: 'Sam', count: 2 },
      { id: 'eva', name: 'Eva', count: 1 },
    ]);
    expect(doneTodayText(done)).toBe('Sam completed 2 and Eva 1 today');
  });

  it('says nothing when nobody did', () => {
    expect(doneTodayText([])).toBe('');
  });
});
