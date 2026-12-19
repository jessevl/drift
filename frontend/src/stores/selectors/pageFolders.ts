/**
 * @file pageFolders.ts
 * @description Page folders: a folder whose `index` points to a `.dpage` inside it. Pure helpers to tell them apart and to move between a folder and its index.
 *
 * Used by: the wiki tree, the item views, the shell's panes.
 */
import { isContainerType } from '@/items/registry';
import type { Item } from '@/items/types';
import { isVisible, type ItemsSnapshot } from './tree';

/** Whether the item is a page folder: a folder that names an index page. */
export function isPageFolder(item: Item): boolean {
  return isContainerType(item.type) && item.index !== '';
}

/** The index page of a page folder, when it is synced and still inside the folder. */
export function indexOf(snapshot: ItemsSnapshot, folder: Item): Item | undefined {
  if (!isPageFolder(folder)) return undefined;
  const index = snapshot.byId[folder.index];
  return index && isVisible(index) && index.parent === folder.id ? index : undefined;
}

/** The page folder an index page belongs to, or undefined for any other item. */
export function folderOfIndex(snapshot: ItemsSnapshot, page: Item): Item | undefined {
  const folder = snapshot.byId[page.parent];
  return folder && isVisible(folder) && isPageFolder(folder) && folder.index === page.id ? folder : undefined;
}

/** What moving an item moves: the page folder for its index page (the page takes its subpages along), else the item itself. */
export function movableOf(snapshot: ItemsSnapshot, item: Item): Item {
  return folderOfIndex(snapshot, item) ?? item;
}
