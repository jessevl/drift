/**
 * @file listedItem.ts
 * @description One item found among the drive's cached listings, as complete as the device can make it. A listing of the compact shape (the drive pane's trees) leaves a file's thumbnails, ThumbHash, meta, cover and excerpt empty (docs/api/items.md, "Shapes"), so a reader that took the first row it met lost the photo: the Info panel's preview and its People photo stayed grey. A row of a richer listing wins; a compact row is completed from the item fetched in full.
 * Used by: useItemById, the file route's Quick Look.
 */
import type { Item } from '@/items/types';
import { isCompactListing } from '../driveStore';

interface ListedItem {
  item: Item;
  /** The item carries every field: a row of a richer listing, or a compact row completed from the full copy. */
  complete: boolean;
}

/** `row` with what a compact row leaves empty taken from `full`, when both are the same version (another version's thumbnails would show the wrong photo); null otherwise. */
export function completedRow(row: Item, full: Item): Item | null {
  if (full.currentVersion !== row.currentVersion) return null;
  return { ...row, cover: full.cover, excerpt: full.excerpt, meta: full.meta, thumbHash: full.thumbHash, thumbs: full.thumbs };
}

/**
 * The item with `id` in the listings: a row of a richer listing first; else a compact row, completed from `full` (the
 * item as fetched on its own) when it is of the same version, so the listing's fresher name and counts stay; else `full` itself.
 */
export function listedItem(listings: Readonly<Record<string, { rows: readonly Item[] }>>, id: string, full: Item | undefined): ListedItem | undefined {
  let compact: Item | undefined;
  for (const [key, listing] of Object.entries(listings)) {
    const row = listing.rows.find((candidate) => candidate.id === id);
    if (!row) continue;
    if (!isCompactListing(key)) return { item: row, complete: true };
    compact ??= row;
  }
  if (!compact) return full ? { item: full, complete: true } : undefined;
  const completed = full ? completedRow(compact, full) : null;
  return completed ? { item: completed, complete: true } : { item: compact, complete: false };
}
