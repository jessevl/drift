/**
 * @file prefetch.ts
 * @description Loading a folder's listing before it is opened: after the pointer rests on a folder row for 150 ms, and when the keyboard moves onto one. The request is the one the folder's own view will make (same sort, shape and filters), so opening it finds the rows in the store.
 *
 * Used by: the row and tile handlers (useItemInteractions), ChildrenView (keyboard focus).
 */
import { serverFilters } from '@/items/filters';
import { isPageFolder } from '@/items/pageFolders';
import type { Item } from '@/items/types';
import { readViewSettings, resolveViewSettings, type ResolvedView } from '@/items/viewSettings';
import { useDriveStore } from '@/stores/driveStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useViewPrefsStore } from '@/stores/viewPrefsStore';
import { shapeOfMode } from './useChildrenRows';

/** How long the pointer rests on a folder before its listing is loaded. */
export const HOVER_PREFETCH_MS = 150;

/** The presentation a folder opens with, read without a hook (what `useViewSettings` would give). */
export function viewOfFolder(folderId: string): ResolvedView {
  const item = useItemsStore.getState().byId[folderId];
  const prefs = useViewPrefsStore.getState().prefs[folderId || 'root'];
  return resolveViewSettings({ pageFolder: Boolean(item?.index) }, item?.viewSettings ?? prefs ?? readViewSettings(undefined));
}

/** Loads the first page of a folder's listing the way its view will ask for it. Page folders open as pages and are skipped. */
export function prefetchFolder(folder: Pick<Item, 'id' | 'type' | 'index'>): void {
  if (folder.type !== 'folder' || isPageFolder(folder)) return;
  const view = viewOfFolder(folder.id);
  void useDriveStore.getState().prefetch(folder.id, view.sort, { shape: shapeOfMode(view.mode), filters: serverFilters(view.filters) });
}

/** A timer per folder, so leaving a row before the delay cancels its prefetch. */
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Starts the delayed prefetch of a folder (the pointer entered its row, or the keyboard reached it). */
export function schedulePrefetch(folder: Pick<Item, 'id' | 'type' | 'index'>): void {
  if (folder.type !== 'folder' || timers.has(folder.id)) return;
  timers.set(
    folder.id,
    setTimeout(() => {
      timers.delete(folder.id);
      prefetchFolder(folder);
    }, HOVER_PREFETCH_MS),
  );
}

/** Cancels a pending prefetch (the pointer left, or the keyboard moved on). */
export function cancelPrefetch(folderId: string): void {
  const timer = timers.get(folderId);
  if (timer === undefined) return;
  clearTimeout(timer);
  timers.delete(folderId);
}
