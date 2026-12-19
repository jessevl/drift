/**
 * @file useAlbumDropTarget.ts
 * @description Makes an album card or row accept dragged photos and videos. Nothing moves: the photos are added to the album as references in one request, with a toast that can undo it. Anything else, and smart albums, are refused with the reason in the drop hint.
 * Used by: the Albums page cards, the Drive pane's album rows.
 */
import type { DragEvent } from 'react';
import type { Item } from '@/items/types';
import { addToAlbum } from '@/items/albums/albumActions';
import { albumName } from '@/items/albums/albumFacts';
import { useDragStore } from '@/stores/dragStore';
import { hasLeftContainer } from './dragUtils';
import { referenceRefusal } from './dropRules';

/** Handlers for the album element, and whether a drag hovers over it (and is refused). */
export function useAlbumDropTarget(album: Item | null, onChanged?: () => void) {
  const id = album?.id ?? null;
  const hovered = useDragStore((s) => id !== null && s.target?.id === id && s.target.reference === true);
  const refused = useDragStore((s) => id !== null && s.target?.id === id && s.target.reference === true && s.target.refusal !== null);

  const over = (event: DragEvent) => {
    if (!album) return;
    const store = useDragStore.getState();
    if (store.items.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const refusal = referenceRefusal(store.items, album);
    // Adding is a copy: "copy" keeps the cursor honest, and the drag source allows copyMove.
    event.dataTransfer.dropEffect = refusal ? 'none' : 'copy';
    store.setTarget({ id: album.id, name: albumName(album), refusal, reference: true });
  };

  const leave = (event: DragEvent) => {
    if (!hasLeftContainer(event)) return;
    const store = useDragStore.getState();
    if (store.target?.id === id) store.setTarget(null);
  };

  const drop = (event: DragEvent) => {
    if (!album) return;
    const store = useDragStore.getState();
    if (store.items.length === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const items = store.items;
    const refusal = referenceRefusal(items, album);
    store.end();
    if (refusal) return;
    void addToAlbum(album, items.map((item) => item.id), onChanged);
  };

  return { handlers: { onDragEnter: over, onDragOver: over, onDragLeave: leave, onDrop: drop }, hovered, refused };
}
