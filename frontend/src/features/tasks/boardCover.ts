/**
 * @file boardCover.ts
 * @description The picture on a board card: the first file linked to the task that is an image with a thumbnail on the server. A task with no such link has no cover. Pure over the items by id, so it is tested.
 *
 * Used by: the board card.
 */
import { hasThumb } from '@/items/children/thumbSizes';
import type { Item } from '@/items/types';
import type { Task } from './types';

export function coverOf(task: Pick<Task, 'linkedItems'>, items: Readonly<Record<string, Item | undefined>>): Item | undefined {
  for (const link of task.linkedItems ?? []) {
    if (link.type !== 'file') continue;
    const item = items[link.id];
    if (item && item.deleted === '' && item.mime.startsWith('image/') && hasThumb(item)) return item;
  }
  return undefined;
}
