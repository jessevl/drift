/**
 * @file rowPeople.ts
 * @description Who an item belongs to in the People column: its creator, then its last editor when that is someone else.
 * Used by: the People cell of the table.
 */
import type { Item } from '@/items/types';
import { editorOf } from '@/items/ui/editedByLine';

/** The people an item belongs to: who created it, and who last changed it when that is someone else. */
export function peopleOf(item: Pick<Item, 'createdBy' | 'lastEditedBy' | 'updatedBy'>): string[] {
  const ids = [item.createdBy, editorOf(item)].filter((id) => id !== '');
  return [...new Set(ids)];
}
