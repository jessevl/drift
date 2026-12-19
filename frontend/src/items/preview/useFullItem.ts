/**
 * @file useFullItem.ts
 * @description The full item for an id: what the device holds, else fetched once the row has stayed highlighted for a moment, so arrowing through search results does not fire a request per row.
 * Used by: the item preview pane, the command palette's preview.
 */
import type { Item } from '@/items/types';
import { useItemById } from '@/items/useItemById';

const FETCH_DELAY_MS = 150;

export function useFullItem(id: string | null): Item | undefined {
  return useItemById(id, FETCH_DELAY_MS);
}
