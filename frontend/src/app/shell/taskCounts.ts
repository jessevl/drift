/**
 * @file taskCounts.ts
 * @description The counts beside Inbox, Today, Upcoming, All and each list in the Tasks pane, counted from the tasks store.
 * Based on planneer@a73f6b2:frontend/src/lib/selectors.ts (the task filter counts)
 *
 * Only open tasks of live lists count: the server keeps the tasks of a trashed list, so they are on the device too (the
 * counting itself is `countTasks` in the task selectors).
 * Used by: the Tasks pane.
 */
import { useMemo } from 'react';
import { getTodayISO } from '@/lib/dateUtils';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { countTasks, type TaskCounts } from '@/stores/selectors/tasks';
import { tasksLists } from '@/stores/selectors/lists';
import { useTaskList } from '@/stores/tasksStore';
import { systemFolder } from './createActions';

/** The counts for the open workspace, kept current as tasks change. */
export function useTaskCounts(): TaskCounts {
  const inboxId = useItemsStore((s) => systemFolder(selectSnapshot(s), 'inbox')?.id ?? null);
  // A string, so the selector result stays equal while the set of lists does.
  const listKey = useItemsStore((s) =>
    tasksLists(selectSnapshot(s))
      .flatMap((group) => group.lists.map((list) => list.id))
      .join(' '),
  );
  const liveLists = useMemo(() => new Set(listKey.split(' ').filter(Boolean)), [listKey]);
  const tasks = useTaskList();
  return useMemo(() => countTasks(tasks, liveLists, inboxId, getTodayISO()), [tasks, liveLists, inboxId]);
}
