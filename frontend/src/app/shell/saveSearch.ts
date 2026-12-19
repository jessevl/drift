/**
 * @file saveSearch.ts
 * @description "Save this search as a smart folder": makes the smart folder from a search's text and chips in the "Smart folders" folder, opens it in the editor with its name selected, and tells the person if it fails.
 * Used by: the command palette (⌘S).
 */
import { toastError } from '@frameer/components';
import { createSmartFolder } from '@/features/smart/createSmart';
import { searchToSmartDoc, smartNameOf, type SearchToSmartInput } from '@/features/smart/searchToSmartDoc';
import type { Item } from '@/items/types';
import type { ItemFilters } from '@/items/viewSettings';

/** Whether a search has anything to save: some text or any chip. */
export function searchIsActive(query: string, filters: ItemFilters): boolean {
  return query.trim() !== '' || (filters.kinds?.length ?? 0) > 0 || (filters.people?.length ?? 0) > 0 || (filters.tags?.length ?? 0) > 0 || (filters.modified !== undefined && filters.modified !== 'any');
}

/** Creates the smart folder; resolves to the new item, or null when it could not be made. */
export async function saveSearchAsSmartFolder(input: SearchToSmartInput): Promise<Item | null> {
  try {
    return await createSmartFolder({ name: smartNameOf(input), doc: searchToSmartDoc(input) });
  } catch (error) {
    toastError(error instanceof Error ? error.message : 'Could not save the search');
    return null;
  }
}
