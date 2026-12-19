/**
 * @file photosPage.ts
 * @description Whether the page on screen is part of Photos (its timeline, albums, map, memories and an album's own page). One flag has two names: Photos calls a photo's star its Favorite with the heart; Drive says Star with the star for everything.
 * Used by: itemMenu, QuickLookHeader, QuickLook.
 */
import { itemIdOfPath, viewOfPath } from '@/app/shell/views';
import { isAlbumMedia } from '@/items/registry';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { usePhotosContextStore } from '@/stores/photosContextStore';

export function onPhotosPage(): boolean {
  if (typeof window === 'undefined') return false;
  const { pathname } = window.location;
  // An album opens as `/i/<id>`; its type places it in Photos.
  const id = itemIdOfPath(pathname);
  return viewOfPath(pathname, id ? useItemsStore.getState().byId[id]?.type : undefined) === 'photos';
}

/** Whether Quick Look calls this item's star its Favorite: a photo or video opened from Photos (its context remembers the tiles, since the address changes to the file's own) or shown on a Photos page. */
export function isFavoriteHere(item: Item): boolean {
  if (!isAlbumMedia(item)) return false;
  return (usePhotosContextStore.getState().origin?.items.some((photo) => photo.id === item.id) ?? false) || onPhotosPage();
}
