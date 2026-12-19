/**
 * @file taskChangesStore.test.ts
 * @description Tests which tasks count as changed by someone else since the list was last open.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { ActivityEntry } from '@/api/homeApi';
import { changedByOthers } from './taskChangesStore';

const entry = (task: string, actor: string, actorName: string, created: string): ActivityEntry => ({ id: `${task}${created}`, item: 'list', actor, actorName, action: 'task_completed', data: { count: 1, task }, created });

describe('changedByOthers', () => {
  const feed = [entry('a', 'sam', 'Sam', '2026-12-10T10:00:00Z'), entry('b', 'me', 'Me', '2026-12-10T09:00:00Z'), entry('c', 'sam', 'Sam', '2026-12-09T08:00:00Z'), entry('a', 'eva', 'Eva', '2026-12-10T07:00:00Z')];

  it('names the latest other person for each task changed after the list was last open', () => {
    expect(changedByOthers(feed, 'me', '2026-12-10T00:00:00Z')).toEqual({ a: 'Sam' });
  });

  it('leaves out my own changes and anything older than the last look', () => {
    expect(changedByOthers(feed, 'me', '2026-12-08T00:00:00Z')).toEqual({ a: 'Sam', c: 'Sam' });
    expect(changedByOthers(feed, 'me', '2026-12-11T00:00:00Z')).toEqual({});
  });
});
