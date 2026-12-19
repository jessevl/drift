/**
 * @file lists.ts
 * @description Selectors for the dedicated views: every task list and every whiteboard, flat or grouped by folder.
 * Based on planneer@a73f6b2:frontend/src/lib/selectors.ts (task collections)
 *
 * Used by: the Tasks and Whiteboards panes of the shell.
 */
import { inDedicatedView } from '@/items/registry';
import { itemComparator } from '@/items/sort';
import type { Item } from '@/items/types';
import { isVisible, type ItemsSnapshot } from './tree';

/** The `.dtasks` files of one folder. `folder` is null for lists at the workspace root. */
export interface TasksListGroup {
  folder: Item | null;
  lists: Item[];
}

function itemsInView(snapshot: ItemsSnapshot, view: 'tasks' | 'whiteboards'): Item[] {
  // The Inbox is a hidden system file, but it is a task list like the others: tasks go to it and are moved to it.
  return Object.values(snapshot.byId).filter((item) => (isVisible(item) || (view === 'tasks' && item.system === 'inbox' && !item.deleted)) && inDedicatedView(item.type, view));
}

/** Items of a view grouped by parent folder: root items first, then folders in manual order; items in manual order. */
function groupByFolder(snapshot: ItemsSnapshot, items: Item[]): TasksListGroup[] {
  const groups = new Map<string, TasksListGroup>();
  for (const item of items) {
    const parent = snapshot.byId[item.parent] ?? null;
    const group = groups.get(item.parent) ?? { folder: parent, lists: [] };
    group.lists.push(item);
    groups.set(item.parent, group);
  }

  const manual = itemComparator({ by: 'order', dir: 'asc' });
  const byFolder = (a: TasksListGroup, b: TasksListGroup) => {
    if (a.folder === null || b.folder === null) return Number(b.folder === null) - Number(a.folder === null);
    return manual(a.folder, b.folder);
  };
  return [...groups.values()].sort(byFolder).map((group) => ({ folder: group.folder, lists: group.lists.sort(manual) }));
}

/** Every task list, grouped by parent folder. */
export function tasksLists(snapshot: ItemsSnapshot): TasksListGroup[] {
  return groupByFolder(snapshot, itemsInView(snapshot, 'tasks'));
}

/** Every whiteboard, grouped by parent folder (`lists` holds the boards). */
export function whiteboardGroups(snapshot: ItemsSnapshot): TasksListGroup[] {
  return groupByFolder(snapshot, itemsInView(snapshot, 'whiteboards'));
}

/** Every whiteboard, by name. */
export function whiteboards(snapshot: ItemsSnapshot): Item[] {
  return itemsInView(snapshot, 'whiteboards').sort(itemComparator({ by: 'name', dir: 'asc' }));
}
