/**
 * @file hrefs.ts
 * @description Where an item opens: a folder in the drive (`/drive/f/<id>`), anything else at `/i/<id>`, where the registry picks its view.
 * Used by: the tree rows, the crumbs, the listing rows, the item actions.
 */
import { isContainerType } from './registry';
import type { Item } from './types';

/** The path of a drive folder's page. */
export const folderHref = (id: string): string => `/drive/f/${encodeURIComponent(id)}`;

/** The path of any item's page. */
export const itemHref = (id: string): string => `/i/${encodeURIComponent(id)}`;

/** The path that opens an item: folders in the drive, everything else through its type's view. */
export function hrefOf(item: Pick<Item, 'id' | 'type'> & { index?: string }): string {
  // A page folder opens as its index page.
  if (item.type === 'folder' && item.index) return itemHref(item.index);
  return isContainerType(item.type) ? folderHref(item.id) : itemHref(item.id);
}

/** Where closing a file's Quick Look goes: the file's folder, or the drive's root. */
export function closeTargetOf(item: Pick<Item, 'parent'>): string {
  return item.parent ? folderHref(item.parent) : '/drive';
}

/** The path that opens a record of a base in its record panel. */
export const recordHref = (base: string, row: string): string => `${itemHref(base)}?row=${encodeURIComponent(row)}`;
