/**
 * @file unsyncedItems.ts
 * @description The one place that fetches an item the device does not hold. Files are listed, not synced, so a reader that looks an id up in the synced store (`byId`) can come up empty for a file that exists; this asks the server once per id and keeps the answer in the visited store, where `useItemById` and the breadcrumb find it.
 * Used by: useItemById (every reader of one item), the link picker's recent list.
 */
import { fetchItemsByIds } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';

/** Ids on their way or answered: one request per id. An id the server did not find, or could not answer, is asked again by the next reader. */
const asked = new Set<string>();

/** Whether the device already holds the item, synced or fetched. */
function held(id: string): boolean {
  return Boolean(useItemsStore.getState().byId[id] ?? useVisitedFoldersStore.getState().byId[id]);
}

/** Ids collected in this tick: a list of rows that each want a file asks once for all of them. */
let batch: string[] = [];

function flush(): void {
  const ids = batch;
  batch = [];
  fetchItemsByIds(ids).then(
    (found) => {
      if (found.length > 0) useVisitedFoldersStore.getState().add(found);
      for (const id of ids) if (!found.some((item) => item.id === id)) asked.delete(id);
    },
    () => {
      for (const id of ids) asked.delete(id); // offline or a server error: the next reader may try again
    },
  );
}

/** Fetches the items the device does not hold, once each and in one request per tick; the answers land in the visited store. Never rejects: a reader shows what it has. */
export function fetchUnsynced(ids: readonly string[]): void {
  for (const id of new Set(ids)) {
    if (id === '' || asked.has(id) || held(id)) continue;
    asked.add(id);
    batch.push(id);
    if (batch.length === 1) queueMicrotask(flush);
  }
}

/** Remembers items a list already returned (the server's Recent, for one), so readers find the files among them without a request. */
export function rememberUnsynced(items: readonly Item[]): void {
  const fresh = items.filter((item) => !useItemsStore.getState().byId[item.id]);
  if (fresh.length > 0) useVisitedFoldersStore.getState().add(fresh);
  for (const item of fresh) asked.add(item.id);
}

/** Forgets what was asked, for tests. */
export function resetUnsyncedItems(): void {
  asked.clear();
}
