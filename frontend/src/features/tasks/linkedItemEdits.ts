/**
 * @file linkedItemEdits.ts
 * @description The list edits behind a task's Links: add an item (once, however often it is picked) and remove one by id.
 *
 * Used by: TaskLinks.
 */
import type { PickedItem } from '@/items/ItemPicker';
import type { LinkedItem } from './types';

export function addLinkedItem(links: readonly LinkedItem[], item: Pick<PickedItem, 'id' | 'type' | 'name'>): LinkedItem[] {
  if (links.some((link) => link.id === item.id)) return [...links];
  return [...links, { type: item.type, id: item.id, title: item.name }];
}

export function removeLinkedItem(links: readonly LinkedItem[], id: string): LinkedItem[] {
  return links.filter((link) => link.id !== id);
}
