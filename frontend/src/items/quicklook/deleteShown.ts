/**
 * @file deleteShown.ts
 * @description Deleting the item Quick Look shows (the header's trash button and the Delete key): it goes to the trash with the toast's Undo, Quick Look moves on to the next item (or closes when it was the last), and the Photos timeline behind drops it, or brings it back after an Undo.
 * Used by: QuickLook, QuickLookHeader.
 */
import { trashItems } from '@/items/actions/operations';
import type { Item } from '@/items/types';
import { usePhotosContextStore } from '@/stores/photosContextStore';
import { useQuickLookStore } from '@/stores/quickLookStore';

export async function deleteShown(item: Item): Promise<void> {
  const changed = () => usePhotosContextStore.getState().changed();
  if (!(await trashItems([item], changed))) return;
  changed();
  useQuickLookStore.getState().removeItem(item.id);
}
