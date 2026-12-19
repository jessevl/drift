/**
 * @file crumbSiblings.ts
 * @description The folders next to a breadcrumb level, for the menu its chevron opens: every visible folder under the same parent, sorted by name, with its color and a count of what is in it. Pure, so it is tested without rendering.
 * Used by: the pill header's crumb menu.
 */
import { ITEM_TYPE_SPECS } from '@/generated/itemTypes';
import { isPageFolder } from '@/items/pageFolders';
import { isContainerType } from '@/items/registry';
import { childrenOf, type ItemsSnapshot } from '@/stores/selectors/tree';
import { strokeOf } from '@frameer/lib/hues';

export interface SiblingFolder {
  id: string;
  name: string;
  /** The folder's own color, else the folder type's. */
  color: string;
  /** Items in it: its synced children plus the files this device does not sync. */
  count: number;
  current: boolean;
}

/** The sibling folders under `parentId` ('' is the workspace root). Page folders are pages in the drive, so they are left out. */
export function siblingFolders(snapshot: ItemsSnapshot, parentId: string, currentId: string): SiblingFolder[] {
  const fallback = ITEM_TYPE_SPECS.folder.glyph.color;
  return childrenOf(snapshot, parentId)
    .filter((item) => isContainerType(item.type) && !isPageFolder(item))
    .map((item) => ({
      id: item.id,
      name: item.name,
      color: strokeOf(item.color) ?? fallback,
      count: childrenOf(snapshot, item.id).length + item.lazyCount,
      current: item.id === currentId,
    }));
}
