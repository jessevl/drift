/**
 * @file dueTasks.ts
 * @description The open tasks due today or earlier in live task lists, kept current as tasks and lists change.
 * Based on planneer@a73f6b2:frontend/src/components/pomodoro/InlineFocusTimer.tsx (the task choice)
 *
 * Used by: Home's Agenda, the focus timer.
 */
import { useMemo } from 'react';
import type { Task } from '@/features/tasks/types';
import { getTodayISO } from '@/lib/dateUtils';
import { selectSnapshot, useItemsStore } from './itemsStore';
import { tasksLists } from './selectors/lists';
import { selectDueTasks } from './selectors/tasks';
import { useTaskList } from './tasksStore';

export function useDueTasks(): Task[] {
  const all = useTaskList();
  const snapshot = useItemsStore(selectSnapshot);
  const today = getTodayISO();
  return useMemo(() => {
    const live = new Set(tasksLists(snapshot).flatMap((group) => group.lists.map((list) => list.id)));
    return selectDueTasks(all, live, today);
  }, [all, snapshot, today]);
}
