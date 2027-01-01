/**
 * @file deleteShown.ts
 * @description Deleting the item Quick Look shows (the header's trash button and the Delete key): it goes to the trash with the toast's Undo, and Quick Look moves on to the next item (or closes when it was the last).
 * Used by: QuickLook, QuickLookHeader.
 */
import { trashItems } from '@/items/actions/operations';
import type { Item } from '@/items/types';
import { useQuickLookStore } from '@/stores/quickLookStore';

export async function deleteShown(item: Item): Promise<void> {
  if (!(await trashItems([item]))) return;
  useQuickLookStore.getState().removeItem(item.id);
}
