/**
 * @file albumWarm.ts
 * @description Opens an album ahead of the tap: the album page's code (preloaded so the open renders it in the
 * same commit) and the album's first page of photos with their thumbnail tokens, fetched when the pointer
 * enters or presses an album card, a search match or a pane row, and taken once by the page that opens.
 * Used by: AlbumsPage, AlbumMatches, the Photos pane's album rows, useAlbumItems.
 */
import { fetchAlbumItems, type AlbumPage } from '@/api/albumsApi';
import { preloadThumbnails } from '@/items/children/useThumbUrl';
import { getTypeDef } from '@/items/registry';

/** The first page of albums the pointer is about to open (hover or press), taken once by the page that opens them. */
const warmed = new Map<string, { at: number; page: Promise<AlbumPage> }>();
const WARM_MS = 20_000;
/** The page size of an album's first page; a warmed page is only taken by a request of this size. */
export const ALBUM_FIRST_PAGE = 120;

/** The album page's code is a lazy chunk (the type registry's View slot): fetched ahead, the first tap does not wait for it. */
export function warmAlbumView(): void {
  void getTypeDef('album').preloadView?.().catch(() => undefined);
}

/** Asks for an album's first page and loads its first thumbnails into the browser's cache, before the page opens. */
export function warmAlbum(id: string): void {
  warmAlbumView();
  const known = warmed.get(id);
  if (known && Date.now() - known.at < WARM_MS) return;
  const page = fetchAlbumItems(id, { sort: undefined, limit: ALBUM_FIRST_PAGE });
  warmed.set(id, { at: Date.now(), page });
  page.then(
    (first) => preloadThumbnails(first.items.slice(0, 30), 'm'),
    () => warmed.delete(id),
  );
}

/** The warmed first page, once; a page older than a few seconds is not trusted. */
export function takeWarmed(id: string): Promise<AlbumPage> | null {
  const known = warmed.get(id);
  warmed.delete(id);
  return known && Date.now() - known.at < WARM_MS ? known.page : null;
}
