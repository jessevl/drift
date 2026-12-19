/**
 * @file itemsStore.ts
 * @description The synced items, normalized by id with an index of each folder's children. The sync engine's events keep it current;
 * its actions go through the offline adapter (and so the sync engine), never to the API.
 * Based on planneer@a73f6b2:frontend/src/stores/pagesStore.ts
 *
 * The editor draft, pagination and the pane's expansion live in their own stores. The tree and list queries are pure selectors (`./selectors`)
 * that read `selectSnapshot(state)`.
 * Used by: every view that shows items.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Item } from '@/items/types';
import {
  offlineCopyItems,
  offlineUndoCopy,
  offlineAddSubpage,
  offlineEnsurePageFolder,
  offlineMovePagesOnto,
  offlineCreateItem,
  offlineDemoteItem,
  offlineMoveItems,
  offlineRestoreItem,
  offlineTrashItem,
  offlineUpdateItem,
  type ItemUpdates,
  type NewItemInput,
} from '@/sync/adapter';
import { syncEngine, type CopyHandle, type DataChangeEvent, type SyncEvent } from '@/sync/engine';
import { buildChildIndex, childKey, type ItemsSnapshot } from './selectors/tree';

interface ItemsState {
  byId: Record<string, Item>;
  /** Parent (or `ROOT`) to the ids of its children; kept up to date as items change. */
  childIds: Record<string, string[]>;
  isLoading: boolean;
  error: string | null;

  /** Replaces every item with the engine's set (a load). */
  applyBulkLoad: (items: Item[]) => void;
  /** Applies one change from the engine. */
  applyChange: (event: DataChangeEvent<Item>) => void;
  setLoading: (loading: boolean) => void;
  /** Empties the store (workspace switch, sign-out). */
  reset: () => void;

  createItem: (input: NewItemInput) => Promise<Item>;
  updateItem: (id: string, updates: ItemUpdates) => Promise<void>;
  renameItem: (id: string, name: string) => Promise<void>;
  moveItems: (ids: string[], target: string) => Promise<void>;
  /** `rows` are the caller's rows of the items, for those the device does not keep (files, folders outside the sync set). */
  copyItems: (ids: string[], target: string, rows?: readonly Item[], listedNames?: readonly string[]) => Promise<CopyHandle>;
  /** Undoes a copy; resolves with the ids that left the view. */
  undoCopy: (copy: CopyHandle) => Promise<string[]>;
  trashItem: (id: string) => Promise<void>;
  /** `row` is the trash list's row, which shows an item trashed elsewhere back at once. */
  restoreItem: (id: string, row?: Item) => Promise<void>;
  /** Adds a page under a page, making the page a page folder first when it is not one. */
  addSubpage: (pageId: string, name: string) => Promise<Item>;
  /** The page folder of a page, made when the page has none yet (its first child turns it into one). Resolves to the folder's id. */
  ensurePageFolder: (pageId: string) => Promise<string>;
  /** Moves pages under another page, making that page a page folder first when it is not one. */
  movePagesOnto: (ids: string[], pageId: string) => Promise<void>;
  demoteItem: (folderId: string) => Promise<void>;
}

const initial = { byId: {}, childIds: {}, isLoading: false, error: null };

/** A copy of the index with the id removed from one parent's list. */
function without(childIds: Record<string, string[]>, parentKey: string, id: string): Record<string, string[]> {
  const list = childIds[parentKey];
  if (!list?.includes(id)) return childIds;
  const next = { ...childIds, [parentKey]: list.filter((x) => x !== id) };
  if (next[parentKey]?.length === 0) delete next[parentKey];
  return next;
}

function removeItem(state: Pick<ItemsState, 'byId' | 'childIds'>, id: string): Pick<ItemsState, 'byId' | 'childIds'> {
  const existing = state.byId[id];
  if (!existing) return state;
  const byId = { ...state.byId };
  delete byId[id];
  return { byId, childIds: without(state.childIds, childKey(existing.parent), id) };
}

function upsertItem(state: Pick<ItemsState, 'byId' | 'childIds'>, item: Item): Pick<ItemsState, 'byId' | 'childIds'> {
  const previous = state.byId[item.id];
  let childIds = state.childIds;
  if (previous && childKey(previous.parent) !== childKey(item.parent)) childIds = without(childIds, childKey(previous.parent), item.id);
  const key = childKey(item.parent);
  if (!childIds[key]?.includes(item.id)) childIds = { ...childIds, [key]: [...(childIds[key] ?? []), item.id] };
  return { byId: { ...state.byId, [item.id]: item }, childIds };
}

export const useItemsStore = create<ItemsState>()(
  devtools(
    (set) => ({
      ...initial,

      applyBulkLoad: (items) => {
        const byId = Object.fromEntries(items.filter((i) => !i.deleted).map((item) => [item.id, item]));
        set({ byId, childIds: buildChildIndex(byId), isLoading: false, error: null }, false, 'applyBulkLoad');
      },

      applyChange: (event) =>
        set(
          (state) => {
            if (event.action === 'bulk-load') return state;
            if (event.action === 'delete') return event.recordId ? removeItem(state, event.recordId) : state;
            const record = event.record;
            if (!record) return state;
            // A trashed item is gone from the synced set, whatever the event says.
            return record.deleted ? removeItem(state, record.id) : upsertItem(state, record);
          },
          false,
          `applyChange/${event.action}`,
        ),

      setLoading: (isLoading) => set({ isLoading }, false, 'setLoading'),
      reset: () => set(initial, false, 'reset'),

      createItem: (input) => offlineCreateItem(input),
      updateItem: (id, updates) => offlineUpdateItem(id, updates),
      renameItem: (id, name) => offlineUpdateItem(id, { name }),
      moveItems: (ids, target) => offlineMoveItems(ids, target),
      copyItems: (ids, target, rows, listedNames) => offlineCopyItems(ids, target, rows, listedNames),
      undoCopy: (copy) => offlineUndoCopy(copy),
      trashItem: (id) => offlineTrashItem(id),
      restoreItem: (id, row) => offlineRestoreItem(id, row),
      addSubpage: (pageId, name) => offlineAddSubpage(pageId, name),
      ensurePageFolder: (pageId) => offlineEnsurePageFolder(pageId),
      movePagesOnto: (ids, pageId) => offlineMovePagesOnto(ids, pageId),
      demoteItem: (folderId) => offlineDemoteItem(folderId),
    }),
    { name: 'ItemsStore' },
  ),
);

const snapshots = new WeakMap<object, ItemsSnapshot>();

/**
 * The state as a selector snapshot. The same object comes back while the items are unchanged, so it is safe to use in a
 * React selector or as a memo dependency.
 */
export function selectSnapshot(state: Pick<ItemsState, 'byId' | 'childIds'>): ItemsSnapshot {
  let snapshot = snapshots.get(state.byId);
  if (!snapshot || snapshot.childIds !== state.childIds) {
    snapshot = { byId: state.byId, childIds: state.childIds };
    snapshots.set(state.byId, snapshot);
  }
  return snapshot;
}

/** One item by id. */
export const selectItem = (id: string) => (state: ItemsState): Item | undefined => state.byId[id];

/**
 * Follows the sync engine: its item events update the store. Returns the function that stops following.
 * The shell calls this once, before loading a workspace.
 */
export function connectItemsStore(): () => void {
  return syncEngine.subscribe((event: SyncEvent) => {
    const store = useItemsStore.getState();
    if (event.type === 'items-changed') {
      const data = event.data as DataChangeEvent<Item>;
      if (data.action === 'bulk-load') store.applyBulkLoad(data.records ?? []);
      else store.applyChange(data);
    } else if (event.type === 'data-loaded') {
      store.setLoading(false);
    }
  });
}
