/**
 * @file pageFolders.ts
 * @description How a page folder shows up in listings: as its index page. In the drive a page folder is one row, named like its index (`Budget.dpages`, or `Budget.dpage` while it has no subpages) with the stacked page glyph, and opening it opens the page; its subpages are never listed there, only in the Pages view and in the page's own subpage list.
 *
 * The row stays the folder's own item (moves, copies and deletes act on the folder, which takes its pages with it); only
 * its name and its link are the page's.
 * Used by: the children listing, the drive tree, `hrefOf`.
 */
import { ITEM_TYPE_SPECS } from '@/generated/itemTypes';
import { PAGE_FOLDER_EXTENSION, splitExtension } from './registry';
import type { Item } from './types';
import { readViewSettings } from './viewSettings';

/** A folder whose `index` names the page it is shown as. */
export function isPageFolder(item: Pick<Item, 'type' | 'index'>): boolean {
  return item.type === 'folder' && item.index !== '';
}

/** A page folder that holds more than its index page: the folder's counter includes the index. */
export function hasSubpages(folder: Pick<Item, 'nativeCount'>): boolean {
  return folder.nativeCount > 1;
}

/** The file name a page is shown under: `Budget.dpages` while it has subpages, `Budget.dpage` while it has none. */
export function pageFileName(baseName: string, subpages: boolean): string {
  return `${baseName}${subpages ? PAGE_FOLDER_EXTENSION : (ITEM_TYPE_SPECS.page.extension ?? '')}`;
}

/** The item as a listing presents it: a page folder carries its index page's file name, with the extension of its subpages. */
export function asListed<T extends Pick<Item, 'type' | 'index' | 'name' | 'nativeCount'>>(item: T): T {
  if (!isPageFolder(item) || splitExtension(item.name, 'folder').ext !== '') return item;
  return { ...item, name: pageFileName(item.name, hasSubpages(item)) };
}

/**
 * The name a page is shown under outside the drive and the tree: its own, except that the index page of a page folder with subpages reads `Budget.dpages`, as the folder does. Pickers, embeds and the Pages home use it, so a page with subpages is not `.dpage` in one place and `.dpages` in another.
 */
export function listedNameOf(item: Pick<Item, 'id' | 'name' | 'parent'>, byId: Readonly<Record<string, Pick<Item, 'index' | 'nativeCount'> | undefined>>): string {
  const folder = item.parent ? byId[item.parent] : undefined;
  if (!folder || folder.index !== item.id || !hasSubpages(folder)) return item.name;
  return pageFileName(splitExtension(item.name, 'page').base, true);
}

/** The folder a file made from a page goes into: next to the outermost page folder, since page folders hold only pages. Null when the page is unknown. */
export function folderBesidePage(byId: Readonly<Record<string, Pick<Item, 'parent' | 'index'> | undefined>>, pageId: string): string | null {
  const page = byId[pageId];
  if (!page) return null;
  let parent = page.parent;
  while (parent && byId[parent]?.index) parent = byId[parent]?.parent ?? '';
  return parent;
}

/** Whether a page folder keeps its subpages out of the Pages tree (its own setting, which follows it to other devices). */
export function hidesSubpagesInTree(folder: Pick<Item, 'viewSettings'> | undefined): boolean {
  return readViewSettings(folder?.viewSettings).hideSubpagesInTree === true;
}
