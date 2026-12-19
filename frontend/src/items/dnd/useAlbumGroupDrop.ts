/**
 * @file useAlbumGroupDrop.ts
 * @description The two drop targets of the Albums page that are not an album: an album group card, which takes albums and other groups (they move inside it; photos are refused, since a group holds albums and not photos), and the dashed "Drop photos to make an album" tile, which takes photos and videos and hands them to the New album dialog.
 *
 * Used by: AlbumsPage.
 */
import type { DragEvent } from 'react';
import type { Item } from '@/items/types';
import { isAlbumMedia } from '@/items/registry';
import { useDragStore } from '@/stores/dragStore';
import { hasLeftContainer } from './dragUtils';
import { useDropTarget } from './useItemDnd';

/** What an album group holds: albums, and groups inside it (plain folders). */
function isGroupContent(item: Pick<Item, 'type' | 'index'>): boolean {
  return item.type === 'album' || (item.type === 'folder' && item.index === '');
}

/**
 * Handlers for an album group card. Albums and groups move into the group (the folder move, with its rules: not into
 * itself, not into its own subfolder); everything else is refused with the reason in the hint.
 */
export function useAlbumGroupDrop(group: Item) {
  const base = useDropTarget({ id: group.id, name: group.name, container: group });
  const holdsOnlyGroupContent = () => useDragStore.getState().items.every(isGroupContent);

  const refuse = (event: DragEvent): boolean => {
    const store = useDragStore.getState();
    if (store.items.length === 0 || holdsOnlyGroupContent()) return false;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'none';
    store.setTarget({ id: group.id, name: group.name, refusal: 'type' });
    return true;
  };
  const over = (event: DragEvent) => {
    // A file dragged in from outside the browser is not an album either; the stage takes it.
    if (useDragStore.getState().items.length === 0) return;
    if (!refuse(event)) base.onDragOver(event);
  };
  const drop = (event: DragEvent) => {
    if (useDragStore.getState().items.length === 0) return;
    if (refuse(event)) {
      useDragStore.getState().end();
      return;
    }
    base.onDrop(event);
  };

  return { handlers: { onDragEnter: over, onDragOver: over, onDragLeave: base.onDragLeave, onDrop: drop }, hovered: base.hovered, refused: base.refused };
}

/** The id of the "make an album" tile in the drag store. */
export const NEW_ALBUM_TILE = 'new-album-tile';

/** Handlers for the dashed tile: photos and videos dropped on it are passed to `onPhotos`. */
export function useNewAlbumTileDrop(onPhotos: (photos: Item[]) => void) {
  const hovered = useDragStore((s) => s.target?.id === NEW_ALBUM_TILE);
  const refused = useDragStore((s) => s.target?.id === NEW_ALBUM_TILE && s.target.refusal !== null);

  const over = (event: DragEvent) => {
    const store = useDragStore.getState();
    if (store.items.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const refusal = store.items.every(isAlbumMedia) ? null : 'photos-only';
    event.dataTransfer.dropEffect = refusal ? 'none' : 'copy';
    const count = store.items.length;
    store.setTarget({ id: NEW_ALBUM_TILE, name: 'a new album', refusal, reference: true, hint: `Make an album of ${count} ${count === 1 ? 'photo' : 'photos'}` });
  };
  const leave = (event: DragEvent) => {
    if (!hasLeftContainer(event)) return;
    const store = useDragStore.getState();
    if (store.target?.id === NEW_ALBUM_TILE) store.setTarget(null);
  };
  const drop = (event: DragEvent) => {
    const store = useDragStore.getState();
    if (store.items.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const items = store.items;
    store.end();
    if (items.every(isAlbumMedia)) onPhotos(items);
  };

  return { handlers: { onDragEnter: over, onDragOver: over, onDragLeave: leave, onDrop: drop }, hovered, refused };
}
