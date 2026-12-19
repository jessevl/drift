/**
 * @file itemsStore.test.ts
 * @description Tests the items store: it follows the engine's events (bulk load, create, update, move, delete, trash), keeps the child index in step, hands out a stable snapshot, and sends its actions through the adapter.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncEvent } from '@/sync/engine';
import { makeItem } from '@/test-utils/items';
import { childrenOf } from './selectors/tree';

const listeners = new Set<(event: SyncEvent) => void>();
vi.mock('@/sync/engine', () => ({
  syncEngine: {
    subscribe: (listener: (event: SyncEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  },
}));

const adapter = {
  offlineCreateItem: vi.fn(async () => makeItem({ id: 'new' })),
  offlineUpdateItem: vi.fn(async () => undefined),
  offlineMoveItems: vi.fn(async () => undefined),
  offlineCopyItems: vi.fn(async () => undefined),
  offlineTrashItem: vi.fn(async () => undefined),
  offlineRestoreItem: vi.fn(async () => undefined),
  offlineDemoteItem: vi.fn(async () => undefined),
};
vi.mock('@/sync/adapter', () => adapter);

const { connectItemsStore, selectItem, selectSnapshot, useItemsStore } = await import('./itemsStore');

const store = () => useItemsStore.getState();
const emit = (event: SyncEvent) => listeners.forEach((l) => l(event));
const kids = (parent: string) => childrenOf(selectSnapshot(store()), parent).map((i) => i.id);

beforeEach(() => {
  store().reset();
  listeners.clear();
  vi.clearAllMocks();
});

describe('events', () => {
  it('replaces everything on a bulk load and builds the child index', () => {
    store().applyBulkLoad([makeItem({ id: 'old' })]);
    store().applyBulkLoad([makeItem({ id: 'f', type: 'folder' }), makeItem({ id: 'a', parent: 'f' }), makeItem({ id: 'b' })]);
    expect(Object.keys(store().byId).sort()).toEqual(['a', 'b', 'f']);
    expect(kids('f')).toEqual(['a']);
    expect(kids('')).toEqual(['f', 'b']); // folders first
    expect(store().isLoading).toBe(false);
  });

  it('leaves trashed items out of a bulk load', () => {
    store().applyBulkLoad([makeItem({ id: 'a' }), makeItem({ id: 'gone', deleted: '2026-01-01 00:00:00.000Z' })]);
    expect(Object.keys(store().byId)).toEqual(['a']);
  });

  it('adds and updates items without duplicating them in the index', () => {
    store().applyChange({ action: 'create', record: makeItem({ id: 'a', name: 'One.dpage' }) });
    store().applyChange({ action: 'update', record: makeItem({ id: 'a', name: 'Two.dpage' }) });
    expect(store().byId.a?.name).toBe('Two.dpage');
    expect(kids('')).toEqual(['a']);
  });

  it('moves an item between parents in the index', () => {
    store().applyBulkLoad([makeItem({ id: 'f1', type: 'folder' }), makeItem({ id: 'f2', type: 'folder' }), makeItem({ id: 'a', parent: 'f1' })]);
    store().applyChange({ action: 'update', record: makeItem({ id: 'a', parent: 'f2' }) });
    expect(kids('f1')).toEqual([]);
    expect(kids('f2')).toEqual(['a']);
    expect(store().childIds.f1).toBeUndefined();
  });

  it('removes deleted items, and items whose record says they are trashed', () => {
    store().applyBulkLoad([makeItem({ id: 'a' }), makeItem({ id: 'b' })]);
    store().applyChange({ action: 'delete', recordId: 'a' });
    store().applyChange({ action: 'update', record: makeItem({ id: 'b', deleted: '2026-01-01 00:00:00.000Z' }) });
    expect(Object.keys(store().byId)).toEqual([]);
    expect(kids('')).toEqual([]);
  });

  it('ignores an unknown deletion and an event without a record', () => {
    store().applyBulkLoad([makeItem({ id: 'a' })]);
    store().applyChange({ action: 'delete', recordId: 'nope' });
    store().applyChange({ action: 'update' });
    expect(Object.keys(store().byId)).toEqual(['a']);
  });
});

describe('selectSnapshot', () => {
  it('returns the same object while the items are unchanged and a new one after a change', () => {
    store().applyBulkLoad([makeItem({ id: 'a' })]);
    const first = selectSnapshot(store());
    expect(selectSnapshot(store())).toBe(first);
    store().applyChange({ action: 'update', record: makeItem({ id: 'a', name: 'Renamed.dpage' }) });
    expect(selectSnapshot(store())).not.toBe(first);
  });

  it('reads one item by id', () => {
    store().applyBulkLoad([makeItem({ id: 'a' })]);
    expect(selectItem('a')(store())?.id).toBe('a');
    expect(selectItem('zzz')(store())).toBeUndefined();
  });
});

describe('connectItemsStore', () => {
  it('follows the engine until it is stopped', () => {
    const stop = connectItemsStore();
    emit({ type: 'items-changed', data: { action: 'bulk-load', records: [makeItem({ id: 'a' })] } });
    emit({ type: 'items-changed', data: { action: 'create', record: makeItem({ id: 'b' }) } });
    expect(Object.keys(store().byId).sort()).toEqual(['a', 'b']);

    store().setLoading(true);
    emit({ type: 'data-loaded', data: { fromCache: false } });
    expect(store().isLoading).toBe(false);

    stop();
    emit({ type: 'items-changed', data: { action: 'create', record: makeItem({ id: 'c' }) } });
    expect(store().byId.c).toBeUndefined();
  });
});

describe('actions', () => {
  it('go through the adapter, not the API', async () => {
    const created = await store().createItem({ type: 'page', name: 'New' });
    expect(created.id).toBe('new');
    await store().updateItem('a', { color: 'red' });
    await store().renameItem('a', 'Renamed.dpage');
    await store().moveItems(['a'], 'f');
    await store().copyItems(['a'], 'root');
    await store().trashItem('a');
    await store().restoreItem('a');
    await store().demoteItem('f');

    expect(adapter.offlineCreateItem).toHaveBeenCalledWith({ type: 'page', name: 'New' });
    expect(adapter.offlineUpdateItem).toHaveBeenCalledWith('a', { color: 'red' });
    expect(adapter.offlineUpdateItem).toHaveBeenCalledWith('a', { name: 'Renamed.dpage' });
    expect(adapter.offlineMoveItems).toHaveBeenCalledWith(['a'], 'f');
    expect(adapter.offlineCopyItems).toHaveBeenCalledWith(['a'], 'root', undefined, undefined);
    expect(adapter.offlineTrashItem).toHaveBeenCalledWith('a');
    expect(adapter.offlineRestoreItem).toHaveBeenCalledWith('a', undefined);
    expect(adapter.offlineDemoteItem).toHaveBeenCalledWith('f');
  });
});
