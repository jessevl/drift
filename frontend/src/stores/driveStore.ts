/**
 * @file driveStore.ts
 * @description Folder listings that go beyond the synced set: a folder's rows are its synced children merged with the pages of `GET /api/folders/{id}/children`, deduplicated by id and kept in the server's sort order. Listings are cached (50 folders in memory, 500 in IndexedDB), shown at once when a folder is opened again and revalidated with the server's ETag.
 *
 * A listing is one view of a folder: a sort, the shape its view mode needs (compact for the table, tiles for the grid,
 * full for cards) and the server-side filters. Each has its own entry, so switching the view mode shows what was loaded
 * for it. An entry knows the ETag of its first page: a revalidation sends it and a `304` keeps every row; a `200`
 * replaces the rows with the fresh first page (paging starts over). A `folders/<id>` event or a change made here marks
 * the folder's entries stale, and the view that shows them revalidates; entries nobody shows revalidate when opened.
 * Used by: ChildrenView, the drive pane, the Photos and Duplicates views' folder lookups, prefetching.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchListing, type ListingFilters, type ListingShape, type ListingSortField } from '@/api/listingApi';
import { DEFAULT_SORT, itemComparator } from '@/items/sort';
import type { FolderListingRow, Item, SortSpec } from '@/items/types';
import { syncEngine, type DataChangeEvent, type SyncEvent } from '@/sync/engine';
import { selectSnapshot, useItemsStore } from './itemsStore';
import { readCachedListing, writeCachedListing } from './listingCache';
import { childrenOf, type ItemsSnapshot } from './selectors/tree';
import { useWorkspaceStore } from './workspaceStore';

export type ListingStatus = 'idle' | 'loading' | 'done' | 'error';

/** What the store keeps of one view of a folder. */
interface ServerListing {
  rows: Item[];
  /** Cursor of the next page; null once the last page was loaded. */
  cursor: string | null;
  status: ListingStatus;
  error?: string;
  /** The validator of the first page, sent back to revalidate. */
  etag?: string;
  /** Bumped by `invalidate`, so a response that arrives afterwards is dropped. */
  generation: number;
  /** The rows may be out of date (a change event, a restored copy from the device): the next load revalidates the first page. */
  stale?: boolean;
}

/** A folder's rows as the view shows them. */
export interface Listing {
  rows: FolderListingRow[];
  cursor: string | null;
  status: ListingStatus;
}

/** The part of a listing request besides the folder and the sort. */
export interface ListingVariant {
  /** The columns the view mode needs; `full` when absent. */
  shape?: ListingShape;
  filters?: ListingFilters;
}

/** Rows to ask the server for per page. */
export const LISTING_PAGE_SIZE = 200;

/** How deep (rows, pages) a refresh of a long listing reaches before it replaces the old rows. */
const REFRESH_ROWS_MAX = 1000;
const REFRESH_PAGES_MAX = 6;

/** Folders whose listings stay in memory; the least recently used go first. */
export const MEMORY_FOLDERS = 50;

/** A folder id with the workspace root as ''. The API and `watchFolder` call the root 'root'. */
function folderKey(folderId: string): string {
  return folderId === 'root' ? '' : folderId;
}

/**
 * Whether a view of a folder has to ask the server for its first page: it was never loaded, or it was marked out of
 * date. Views that need only the first page (the pane trees: folders sort first) load when this holds; paging on would
 * pull every file of a large folder just to draw its subfolders.
 */
export function needsFirstPage(listing: ServerListing | undefined): boolean {
  return !listing || (listing.status === 'idle' && (listing.stale === true || (listing.cursor === null && listing.rows.length === 0)));
}

/** A stable text for a filter set: empty when it filters nothing. */
export function filtersKey(filters: ListingFilters | undefined): string {
  if (!filters) return '';
  const parts: string[] = [];
  for (const name of ['types', 'kinds', 'by', 'tags', 'ext'] as const) {
    const values = filters[name];
    if (values?.length) parts.push(`${name}=${[...values].sort().join(',')}`);
  }
  if (filters.modified && filters.modified !== 'any') parts.push(`modified=${filters.modified}`);
  return parts.join('&');
}

export function listingKey(folderId: string, sort: SortSpec, variant?: ListingVariant): string {
  const shape = variant?.shape ?? 'full';
  const filters = filtersKey(variant?.filters);
  return `${folderKey(folderId)}|${sort.by}|${sort.dir}${sort.foldersFirst === false ? '|mixed' : ''}${shape === 'full' ? '' : `|${shape}`}${filters ? `|${filters}` : ''}`;
}

/** Whether a listing key is for the compact shape, whose rows leave the thumbnail, ThumbHash and meta empty. */
export function isCompactListing(key: string): boolean {
  return key.split('|').includes('compact');
}

/** The part of a key after the folder: what tells one view of the folder from another. */
const variantOf = (key: string): string => key.slice(key.indexOf('|') + 1);
const folderOfKey = (key: string): string => key.slice(0, key.indexOf('|'));

/**
 * Merges a folder's synced children with the rows the server returned. A synced item wins over a server row with its id
 * (it is newer, and a change still waiting to be sent is already in it), and a server row whose synced version has left
 * the folder is dropped. The result follows the sort.
 */
export function mergeRows(synced: readonly Item[], server: readonly Item[], folderId: string, snapshot: ItemsSnapshot, sort: SortSpec): FolderListingRow[] {
  const compare = itemComparator(sort);
  const seen = new Set<string>();
  const own: FolderListingRow[] = [];
  for (const item of synced) {
    seen.add(item.id);
    own.push({ item, synced: true });
  }

  const listed: FolderListingRow[] = [];
  for (const item of server) {
    if (seen.has(item.id)) continue; // a synced item, or a row the pages returned twice
    seen.add(item.id);
    const local = snapshot.byId[item.id];
    if (local && local.parent !== folderKey(folderId)) continue; // moved away or trashed here since the page was fetched
    if (item.deleted || item.hidden) continue;
    listed.push({ item, synced: false });
  }
  listed.sort((a, b) => compare(a.item, b.item));

  // Both lists are in order: one pass merges them. (A folder with tens of thousands of synced children is not sorted again for every page.)
  const sortedSynced = own.every((row, i) => i === 0 || compare((own[i - 1] as FolderListingRow).item, row.item) <= 0) ? own : own.sort((a, b) => compare(a.item, b.item));
  const rows: FolderListingRow[] = [];
  let i = 0;
  let j = 0;
  while (i < sortedSynced.length && j < listed.length) {
    const a = sortedSynced[i] as FolderListingRow;
    const b = listed[j] as FolderListingRow;
    if (compare(a.item, b.item) <= 0) {
      rows.push(a);
      i++;
    } else {
      rows.push(b);
      j++;
    }
  }
  while (i < sortedSynced.length) rows.push(sortedSynced[i++] as FolderListingRow);
  while (j < listed.length) rows.push(listed[j++] as FolderListingRow);
  return rows;
}

/** The sorted synced children of a folder, kept for as long as the snapshot is the same object (every page of a big folder asks again). */
const syncedChildren = new WeakMap<ItemsSnapshot, Map<string, Item[]>>();

function sortedSyncedChildren(snapshot: ItemsSnapshot, folderId: string, sort: SortSpec): Item[] {
  let byKey = syncedChildren.get(snapshot);
  if (!byKey) syncedChildren.set(snapshot, (byKey = new Map()));
  const key = `${folderKey(folderId)}|${sort.by}|${sort.dir}|${sort.foldersFirst === false}`;
  let children = byKey.get(key);
  if (!children) byKey.set(key, (children = childrenOf(snapshot, folderKey(folderId), sort, sort.foldersFirst !== false)));
  return children;
}

interface DriveState {
  listings: Record<string, ServerListing>;
  /** Folders with a listing in memory, most recently used first. */
  recent: string[];

  /** The rows of a folder in a sort: synced children merged with the server pages loaded so far. */
  listing: (folderId: string, sort?: SortSpec, variant?: ListingVariant) => Listing;
  /**
   * Loads the next server page of a view of a folder; the first page when none is loaded, or when the listing is marked
   * stale (then with the validator, so an unchanged folder costs a `304`). Does nothing while loading or after the last page.
   */
  loadMore: (folderId: string, sort?: SortSpec, variant?: ListingVariant) => Promise<void>;
  /** Revalidates the first page of a view of a folder, whatever its state: what a view does when it opens a folder it has seen. */
  revalidate: (folderId: string, sort?: SortSpec, variant?: ListingVariant) => Promise<void>;
  /** Loads a view of a folder nobody shows yet (hovering it, keyboard focus), unless it is already here. */
  prefetch: (folderId: string, sort?: SortSpec, variant?: ListingVariant) => Promise<void>;
  /** Marks the server pages of a folder (all its views) out of date. The rows stay listed until the fresh first page arrives: a folder that blanked on every change would pull a row out from under the pointer mid-drag. */
  invalidate: (folderId: string) => void;
  /** Drops items from every cached listing (they were trashed or deleted); a listing that held none keeps its object, so its views do not render again. */
  forget: (...itemIds: string[]) => void;
  /** Replaces an item's row in every cached listing with a newer version (it was renamed or tagged through the API). */
  patch: (item: Item) => void;
  /** Puts a row into the cached listings of its folder, replacing an older version (an item that left the sync set but still exists). */
  adopt: (item: Item) => void;
  reset: () => void;
}

export const useDriveStore = create<DriveState>()(
  devtools(
    (set, get) => {
      /** Marks a folder as used and evicts the least recently used beyond the limit. */
      const touch = (folder: string) => {
        set(
          (state) => {
            const recent = [folder, ...state.recent.filter((f) => f !== folder)];
            if (recent.length <= MEMORY_FOLDERS) return { recent };
            const evicted = new Set(recent.slice(MEMORY_FOLDERS));
            return {
              recent: recent.slice(0, MEMORY_FOLDERS),
              listings: Object.fromEntries(Object.entries(state.listings).filter(([key]) => !evicted.has(folderOfKey(key)))),
            };
          },
          false,
          'touch',
        );
      };

      const load = async (folderId: string, sort: SortSpec, variant: ListingVariant | undefined, force: boolean): Promise<void> => {
        const key = listingKey(folderId, sort, variant);
        const folder = folderKey(folderId);
        touch(folder);
        const workspace = useWorkspaceStore.getState().currentWorkspaceId;
        if (!workspace) return;

        let current = get().listings[key];
        if (current && current.status === 'loading') return;
        // The generation this load belongs to: a change that comes in while it waits (cache read, request) drops its answer.
        const generation = current?.generation ?? 0;
        if (!current) {
          // Claim the entry before waiting, so a second call (and an invalidation) sees a load in progress.
          set((s) => ({ listings: { ...s.listings, [key]: { rows: [], cursor: null, status: 'loading', generation } } }), false, 'claim');
          // After a reload the device may hold the folder's first page: show it while the server answers.
          const cached = await readCachedListing(workspace, folder, variantOf(key));
          const claimed = get().listings[key];
          if (!claimed) return;
          if (cached && claimed.generation === generation && claimed.rows.length === 0) {
            set((s) => ({ listings: { ...s.listings, [key]: { ...claimed, rows: cached.rows, cursor: cached.cursor, etag: cached.etag, stale: true } } }), false, 'hydrate');
          }
          set((s) => (s.listings[key] ? { listings: { ...s.listings, [key]: { ...s.listings[key], status: 'idle' } } } : s), false, 'unclaim');
          current = get().listings[key];
          if (current && current.generation !== generation) return; // invalidated meanwhile: the view asks again
        }
        if (force && current && !current.stale) {
          const fresh = current;
          set((s) => ({ listings: { ...s.listings, [key]: { ...fresh, stale: true } } }), false, 'revalidate');
          current = get().listings[key];
        }
        if (current && current.status === 'done' && !current.stale) return;

        // The first page when nothing is loaded or the rows are stale; otherwise the page after the last one.
        const restart = !current || current.stale === true || current.cursor === null;
        if (!restart && current?.cursor === null) return;

        const update = (patch: Partial<ServerListing>) =>
          set(
            (state) => {
              const latest = state.listings[key];
              if (latest && latest.generation !== generation) return state; // invalidated while loading
              return { listings: { ...state.listings, [key]: { rows: [], cursor: null, status: 'idle', generation, ...latest, ...patch } } };
            },
            false,
            'load',
          );

        update({ status: 'loading', error: undefined });
        try {
          // The server cannot sort by manual order; it pages by name and the merge sorts the rows.
          const serverSort = sort.by === 'order' ? { ...DEFAULT_SORT, foldersFirst: sort.foldersFirst } : sort;
          const response = await fetchListing(
            {
              folder: folder === '' ? 'root' : folder,
              workspace,
              sort: serverSort.by as ListingSortField,
              dir: serverSort.dir,
              foldersFirst: serverSort.foldersFirst,
              limit: LISTING_PAGE_SIZE,
              cursor: restart ? undefined : (current?.cursor ?? undefined),
              shape: variant?.shape ?? 'full',
              filters: variant?.filters,
            },
            restart && current && current.rows.length > 0 ? current.etag : undefined,
          );
          if (response.notModified) {
            // Nothing changed: every row, and the position in the folder, stay.
            update({ stale: false, status: get().listings[key]?.cursor == null ? 'done' : 'idle' });
            return;
          }
          // The first page of a fresh load replaces the stale rows; later pages add to them.
          const kept = restart ? [] : (get().listings[key]?.rows ?? []);
          const known = new Set(kept.map((item) => item.id));
          let fresh = response.items.filter((item) => !known.has(item.id));
          let cursor = response.nextCursor;
          // A listing the person had scrolled into several pages is refreshed to the same depth before it replaces the
          // old rows (a change every second, such as a long upload, would otherwise cut it back to the first page).
          const depth = restart && current && current.rows.length > LISTING_PAGE_SIZE ? Math.min(current.rows.length, REFRESH_ROWS_MAX) : 0;
          for (let pages = 1; cursor !== null && fresh.length < depth && pages < REFRESH_PAGES_MAX; pages++) {
            const more = await fetchListing({
              folder: folder === '' ? 'root' : folder,
              workspace,
              sort: serverSort.by as ListingSortField,
              dir: serverSort.dir,
              foldersFirst: serverSort.foldersFirst,
              limit: LISTING_PAGE_SIZE,
              cursor,
              shape: variant?.shape ?? 'full',
              filters: variant?.filters,
            });
            if (get().listings[key]?.generation !== generation) return; // invalidated while loading: the next load starts over
            if (more.notModified) break;
            const seen = new Set(fresh.map((item) => item.id));
            fresh = [...fresh, ...more.items.filter((item) => !seen.has(item.id))];
            cursor = more.nextCursor;
          }
          update({
            rows: [...kept, ...fresh],
            stale: false,
            cursor,
            status: cursor === null ? 'done' : 'idle',
            ...(restart ? { etag: response.etag } : {}),
          });
          if (restart && response.etag) {
            void writeCachedListing(workspace, folder, variantOf(key), { rows: response.items, cursor: response.nextCursor, etag: response.etag });
          }
        } catch (error) {
          update({ status: 'error', error: error instanceof Error ? error.message : String(error) });
        }
      };

      return {
        listings: {},
        recent: [],

        listing: (folderId, sort = DEFAULT_SORT, variant) => {
          const snapshot = selectSnapshot(useItemsStore.getState());
          const server = get().listings[listingKey(folderId, sort, variant)];
          const synced = sortedSyncedChildren(snapshot, folderId, sort);
          return {
            rows: mergeRows(synced, server?.rows ?? [], folderId, snapshot, sort),
            cursor: server?.cursor ?? null,
            status: server?.status ?? 'idle',
          };
        },

        loadMore: (folderId, sort = DEFAULT_SORT, variant) => load(folderId, sort, variant, false),

        revalidate: (folderId, sort = DEFAULT_SORT, variant) => load(folderId, sort, variant, true),

        prefetch: async (folderId, sort = DEFAULT_SORT, variant) => {
          if (get().listings[listingKey(folderId, sort, variant)]) return;
          await load(folderId, sort, variant, false);
        },

        invalidate: (folderId) => {
          const prefix = `${folderKey(folderId)}|`;
          set(
            (state) => ({
              listings: Object.fromEntries(
                Object.entries(state.listings).map(([key, value]) =>
                  key.startsWith(prefix) ? [key, { ...value, status: 'idle', error: undefined, generation: value.generation + 1, stale: true } satisfies ServerListing] : [key, value],
                ),
              ),
            }),
            false,
            'invalidate',
          );
        },

        forget: (...itemIds) =>
          set(
            (state) => {
              const gone = new Set(itemIds);
              return {
                listings: Object.fromEntries(
                  Object.entries(state.listings).map(([key, value]) => [key, value.rows.some((row) => gone.has(row.id)) ? { ...value, rows: value.rows.filter((row) => !gone.has(row.id)) } : value]),
                ),
              };
            },
            false,
            'forget',
          ),

        patch: (item) =>
          set(
            (state) => ({
              listings: Object.fromEntries(
                Object.entries(state.listings).map(([key, value]) => [key, { ...value, rows: value.rows.map((row) => (row.id === item.id ? item : row)) }]),
              ),
            }),
            false,
            'patch',
          ),

        adopt: (item) =>
          set(
            (state) => {
              const prefix = `${folderKey(item.parent)}|`;
              return {
                listings: Object.fromEntries(
                  Object.entries(state.listings).map(([key, value]) =>
                    key.startsWith(prefix)
                      ? [key, { ...value, rows: value.rows.some((row) => row.id === item.id) ? value.rows.map((row) => (row.id === item.id ? item : row)) : [...value.rows, item] }]
                      : [key, value],
                  ),
                ),
              };
            },
            false,
            'adopt',
          ),

        reset: () => set({ listings: {}, recent: [] }, false, 'reset'),
      };
    },
    { name: 'DriveStore' },
  ),
);

/**
 * Follows the sync engine: a change in a watched folder marks its listings stale (only that folder is revalidated), and a
 * deleted item leaves every listing. Returns the function that stops following.
 */
export function connectDriveStore(): () => void {
  return syncEngine.subscribe((event: SyncEvent) => {
    const store = useDriveStore.getState();
    if (event.type === 'folder-changed') {
      store.invalidate((event.data as { folder: string }).folder);
    } else if (event.type === 'items-changed') {
      const data = event.data as DataChangeEvent<Item>;
      if (data.action === 'delete' && data.recordId) {
        // A record on a delete event means the item still exists and only left this device's sync set.
        if (data.record) store.adopt(data.record);
        else store.forget(data.recordId);
      }
    }
  });
}
