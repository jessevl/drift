/**
 * @file offline.ts
 * @description Whether an item is available offline: it is marked itself, or it lies inside a marked folder (its `path` lists the ids of its ancestors).
 * Used by: the offline badge, the item menu.
 */
import type { Item } from '@/items/types';

export function isAvailableOffline(marks: Readonly<Record<string, unknown>>, item: Pick<Item, 'id' | 'path'>): boolean {
  if (marks[item.id] !== undefined) return true;
  for (const ancestor of item.path.split('/')) {
    if (ancestor !== '' && marks[ancestor] !== undefined) return true;
  }
  return false;
}

/** Whether the item itself carries the mark (as opposed to inheriting it from a folder). */
export function isMarkedOffline(marks: Readonly<Record<string, unknown>>, id: string): boolean {
  return marks[id] !== undefined;
}
