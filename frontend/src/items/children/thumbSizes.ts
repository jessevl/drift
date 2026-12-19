/**
 * @file thumbSizes.ts
 * @description Small facts about thumbnails that components share: whether an item has one, and which of the server's sizes is sharp for a tile of a given width.
 * Used by: Thumb, TileMode, the Photos view, the Recent strip, the Duplicates view.
 */
import type { ThumbSize } from '@/items/registry';
import { fileFamilyOf } from '@/items/glyphKinds';
import type { Item } from '@/items/types';

/** Whether an item has a thumbnail at all (the server made one). */
export function hasThumb(item: Pick<Item, 'thumbs'>): boolean {
  return item.thumbs !== null && Object.keys(item.thumbs).length > 0;
}

/**
 * Whether the thumbnail shows what the file is, at row size: a photo or a video frame does, a document's first page is
 * a white square at 32 px, so documents (a PDF, an office file) keep their kind glyph in small slots.
 */
export function hasPicture(item: Pick<Item, 'type' | 'thumbs' | 'name' | 'mime'>): boolean {
  if (!hasThumb(item)) return false;
  if (item.type !== 'file') return true;
  const family = fileFamilyOf(item);
  return family === 'image' || family === 'video';
}

/** The thumbnail size that is sharp for a tile this wide (CSS pixels): the small one up to 256 device pixels, else the medium one. */
export function thumbSizeForWidth(cssWidth: number): ThumbSize {
  return cssWidth * (globalThis.devicePixelRatio || 1) <= 256 ? 's' : 'm';
}
