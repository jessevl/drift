/**
 * @file useTaskLists.ts
 * @description The task lists of the workspace as the task views need them: every live `.dtasks` file in the order of the Tasks pane, and the Inbox (the system file `Tasks/Inbox.dtasks`).
 * Based on planneer@a73f6b2:frontend/src/stores/pagesStore.ts (useTaskCollections)
 *
 * Used by: the quick-add field, the task forms, the landing and the board.
 */
import { useMemo } from 'react';
import type { Item } from '@/items/types';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { tasksLists } from '@/stores/selectors/lists';

/** Every live task list, grouped under its folder in the pane's order, as one flat list. */
export function useTaskLists(): Item[] {
  const snapshot = useItemsStore(selectSnapshot);
  return useMemo(() => tasksLists(snapshot).flatMap((group) => group.lists), [snapshot]);
}

/** The Inbox list, when it is on this device. */
export function useInbox(): Item | undefined {
  const lists = useTaskLists();
  return useMemo(() => lists.find((list) => list.system === 'inbox'), [lists]);
}

/** The ids of the live task lists, for filtering tasks of trashed lists out. */
export function useLiveListIds(): ReadonlySet<string> {
  const lists = useTaskLists();
  return useMemo(() => new Set(lists.map((list) => list.id)), [lists]);
}
