/**
 * @file useChildrenRows.ts
 * @description The rows of a folder for a view: the synced children, the server's listing, or both merged by id in the chosen sort. Asks the server for the shape the view mode needs and for the view's filters, shows a folder it has seen before at once and revalidates it, keeps the folder watched, and gives the view a way to ask for the next page.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageCollection.tsx (the data part)
 *
 * Used by: ChildrenView.
 */
import { useCallback, useEffect, useMemo } from 'react';
import type { ListingShape } from '@/api/listingApi';
import { serverFilters } from '@/items/filters';
import { asListed } from '@/items/pageFolders';
import { itemComparator } from '@/items/sort';
import type { ChildrenMode, Item, SortSpec } from '@/items/types';
import type { ItemFilters } from '@/items/viewSettings';
import { filtersKey, listingKey, needsFirstPage, useDriveStore, type ListingStatus, type ListingVariant } from '@/stores/driveStore';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { childrenOf } from '@/stores/selectors/tree';
import { syncEngine } from '@/sync/engine';

/** Where a listing's rows come from. */
export type ChildrenSource = 'synced' | 'listing' | 'merged';

/** The columns a view mode needs: the subpage list shows text; the table and grid thumbnails too; the visual mode (page text on its tiles) everything. */
export function shapeOfMode(mode: ChildrenMode): ListingShape {
  if (mode === 'list') return 'compact';
  return mode === 'table' || mode === 'grid' ? 'tiles' : 'full';
}

export interface ChildrenRows {
  items: Item[];
  status: ListingStatus;
  /** The server has more rows after the ones loaded. */
  hasMore: boolean;
  loadMore: () => void;
}

export function useChildrenRows(containerId: string, sort: SortSpec, source: ChildrenSource, mode: ChildrenMode = 'visual', filters: ItemFilters = {}): ChildrenRows {
  const snapshot = useItemsStore(selectSnapshot);
  const listings = useDriveStore((s) => s.listings);
  const listing = useDriveStore((s) => s.listing);
  const loadMoreRows = useDriveStore((s) => s.loadMore);
  const revalidate = useDriveStore((s) => s.revalidate);
  const shape = shapeOfMode(mode);
  const wanted = serverFilters(filters);
  const wantedKey = filtersKey(wanted);
  // A new object only when the filters change, so effects keyed on it do not run on every render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const variant = useMemo<ListingVariant>(() => ({ shape, filters: wanted }), [shape, wantedKey]);
  const key = listingKey(containerId, sort, variant);
  const server = listings[key];
  const useServer = source !== 'synced';

  // The folder is watched while it is shown, so changes made elsewhere reload the listing.
  useEffect(() => {
    if (!useServer) return;
    const topic = containerId === '' ? 'root' : containerId;
    syncEngine.watchFolder(topic);
    return () => syncEngine.unwatchFolder(topic);
  }, [containerId, useServer]);

  // A folder seen before shows its cached rows now; the server is asked once, with the validator, whether they still hold.
  useEffect(() => {
    if (useServer) void revalidate(containerId, sort, variant);
  }, [useServer, revalidate, containerId, sort, variant]);

  // The first page, and again after a change marked the listing stale.
  useEffect(() => {
    if (useServer && needsFirstPage(server)) void loadMoreRows(containerId, sort, variant);
  }, [useServer, server, containerId, sort, variant, loadMoreRows]);

  const items = useMemo(() => {
    // A page folder is listed as its index page (Budget.dpages), whatever the listing.
    if (source === 'synced') return childrenOf(snapshot, containerId, sort).map(asListed);
    if (source === 'listing') return [...(server?.rows ?? [])].sort(itemComparator(sort)).map(asListed);
    // `listings` is a dependency: the store function reads the same state, and a new page must produce new rows.
    return listing(containerId, sort, variant).rows.map((row) => asListed(row.item));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, snapshot, containerId, sort, variant, server, listing, listings]);

  const loadMore = useCallback(() => {
    if (useServer) void loadMoreRows(containerId, sort, variant);
  }, [useServer, loadMoreRows, containerId, sort, variant]);

  return { items, status: server?.status ?? 'idle', hasMore: useServer && (server?.cursor ?? null) !== null, loadMore };
}
