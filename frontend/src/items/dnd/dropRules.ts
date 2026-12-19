/**
 * @file dropRules.ts
 * @description Whether dragged items may be dropped into a container, and the sentence that says what the drop does ("Move 3 items to Kitchen").
 * Based on planneer@a73f6b2:frontend/src/hooks/useTreeDragAndDrop.ts (the descendant check) and the registry's `canAccept`
 *
 * Pure, so the rules are tested without a browser. The workspace root accepts everything; any other container asks the
 * registry whether it accepts each dragged type. A page folder counts as a page, so it can be dropped onto a plain page.
 * Used by: the drop targets (rows, tiles, tree rows, crumbs), the drop hint, the destination picker.
 */
import { getTypeDef } from '@/items/registry';
import { isPageFolder } from '@/items/pageFolders';
import type { Item, ItemType } from '@/items/types';
import type { DropRefusal } from '@/stores/dragStore';

/** The type a page folder stands for. */
const PAGE: ItemType = 'page';

/** The container items are dropped into: a folder, or null for the workspace root. `index` is set on a page folder, which takes what a page takes (only pages). */
export type DropContainer = (Pick<Item, 'id' | 'type' | 'path'> & Partial<Pick<Item, 'index'>>) | null;

/**
 * Why the items cannot go into the container, or null when they can. Moving into the folder an item is already in is
 * pointless (refused); copying there makes a duplicate (allowed).
 */
export function dropRefusal(items: readonly Pick<Item, 'id' | 'type' | 'parent' | 'system' | 'index'>[], container: DropContainer, copy: boolean): DropRefusal | null {
  if (items.length === 0) return 'type';
  const targetId = container?.id ?? '';
  for (const item of items) {
    // The system folders (Pages, Tasks, ...) stay where they are.
    if (item.system !== '') return 'system';
    if (item.id === targetId) return 'self';
    // The container lies below the dragged item when its path passes through it.
    if (container?.path.includes(`/${item.id}/`)) return 'descendant';
    // A page folder is its index page: it takes what a page takes, so a task list or a plain folder goes next to it (the server refuses it too).
    if (container && !getTypeDef(container.index ? PAGE : container.type).canAccept(isPageFolder(item) ? PAGE : item.type)) return 'type';
  }
  if (!copy && items.every((item) => item.parent === targetId)) return 'same-folder';
  return null;
}

const REFUSALS: Record<DropRefusal, string> = {
  self: 'An item cannot go into itself',
  descendant: 'A folder cannot go into one of its own folders',
  type: 'This item cannot hold that',
  'same-folder': 'Already in this folder',
  system: 'Pages, Tasks and Whiteboards stay where they are',
  'photos-only': 'Only photos and videos can go in an album',
  'smart-album': 'A smart album fills itself from its rules',
};

/** "Move 3 items to Kitchen", or the reason the drop is refused. */
export function dropHintText(count: number, targetName: string, copy: boolean, refusal: DropRefusal | null): string {
  if (refusal) return REFUSALS[refusal];
  return `${copy ? 'Copy' : 'Move'} ${count} ${count === 1 ? 'item' : 'items'} to ${targetName}`;
}

/** A photo, to ask whether the album would take one at all. */
const SAMPLE_PHOTO = { type: 'file', mime: 'image/jpeg' } as const;

/** Why dragged items cannot be added to the album as references, or null when they can. A smart album fills itself and refuses even a photo. */
export function referenceRefusal(items: readonly Pick<Item, 'type' | 'mime'>[], album: Pick<Item, 'type' | 'excerpt'>): DropRefusal | null {
  if (items.length === 0) return 'type';
  const { acceptsReference } = getTypeDef(album.type);
  if (items.every((item) => acceptsReference(album, item))) return null;
  return acceptsReference(album, SAMPLE_PHOTO) ? 'photos-only' : 'smart-album';
}

/** "Add 3 photos to Lisbon", or the reason the drop is refused. */
export function referenceHintText(count: number, albumName: string, refusal: DropRefusal | null): string {
  if (refusal) return REFUSALS[refusal];
  return `Add ${count} ${count === 1 ? 'photo' : 'photos'} to ${albumName}`;
}
