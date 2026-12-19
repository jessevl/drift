/**
 * @file discardUntouched.ts
 * @description A page made by "New page" that was only opened and left (same name, nothing typed, no cover, icon, tag or subpage) goes away when the person leaves it: it is moved to the trash and purged from there at once, so it leaves no trash entry. The purge waits for the server to have the page (the create and the trash are queued behind each other) and tries a few times; if the tab closes first the page is left in the trash, where it can be emptied.
 * Used by: PageBody.
 */
import { purgeTrashItem } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import { forgetFreshPage, freshPageName, wasPageEdited } from '@/lib/freshPages';
import { useItemsStore } from '@/stores/itemsStore';

/** Whether a page made in this visit is still exactly as it was made. */
export function isUntouched(item: Item | undefined, startedAs: string | undefined, edited: boolean, hasSubpages: boolean): boolean {
  if (!item || startedAs === undefined || edited || hasSubpages || item.deleted) return false;
  return item.name === startedAs && !item.icon && !item.cover && !(item.tags && item.tags.length > 0);
}

const PURGE_DELAYS_MS = [1200, 3000, 8000];

async function purgeSoon(id: string): Promise<void> {
  for (const delay of PURGE_DELAYS_MS) {
    await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      await purgeTrashItem(id);
      return;
    } catch {
      // Not on the server or not in its trash yet: try again.
    }
  }
}

/** Called when a page's view closes. */
export function discardIfUntouched(id: string): void {
  // The view can also be rebuilt in place (the window crossing the phone breakpoint swaps the shell): the page is still the one on screen then.
  if (window.location.pathname.includes(id)) return;
  const startedAs = freshPageName(id);
  const store = useItemsStore.getState();
  const item = store.byId[id];
  const hasSubpages = Object.values(store.byId).some((other) => other.parent === id && !other.deleted);
  const edited = wasPageEdited(id);
  forgetFreshPage(id);
  if (!isUntouched(item, startedAs, edited, hasSubpages)) return;
  void store
    .trashItem(id)
    .then(() => purgeSoon(id))
    .catch(() => undefined);
}
