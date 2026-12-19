/**
 * @file unsyncedItems.test.ts
 * @description Tests the shared fetch of items the device does not hold: one request per tick for all ids, none for what is synced or visited, one per id, and a retry after a miss or an error.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const fetchItemsByIds = vi.fn();
vi.mock('@/api/itemsApi', () => ({ fetchItemsByIds: (...args: unknown[]) => fetchItemsByIds(...args) }));

const { fetchUnsynced, rememberUnsynced, resetUnsyncedItems } = await import('./unsyncedItems');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useVisitedFoldersStore } = await import('@/stores/visitedFoldersStore');

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  fetchItemsByIds.mockReset();
  resetUnsyncedItems();
  useItemsStore.getState().reset();
  useVisitedFoldersStore.getState().reset();
});

describe('fetchUnsynced', () => {
  it('asks once for every id wanted in the same tick, and keeps the answers', async () => {
    fetchItemsByIds.mockResolvedValue([makeItem({ id: 'a', type: 'file', name: 'a.pdf' }), makeItem({ id: 'b', type: 'file', name: 'b.pdf' })]);
    fetchUnsynced(['a', 'b', 'a']);
    fetchUnsynced(['b']);
    await settle();
    expect(fetchItemsByIds).toHaveBeenCalledTimes(1);
    expect(fetchItemsByIds).toHaveBeenCalledWith(['a', 'b']);
    expect(Object.keys(useVisitedFoldersStore.getState().byId).sort()).toEqual(['a', 'b']);
  });

  it('leaves out what the device holds and what was asked before', async () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'synced' })]);
    useVisitedFoldersStore.getState().add([makeItem({ id: 'seen', type: 'file' })]);
    fetchItemsByIds.mockResolvedValue([makeItem({ id: 'far', type: 'file' })]);
    fetchUnsynced(['synced', 'seen', '', 'far']);
    await settle();
    fetchUnsynced(['far']);
    await settle();
    expect(fetchItemsByIds).toHaveBeenCalledTimes(1);
    expect(fetchItemsByIds).toHaveBeenCalledWith(['far']);
  });

  it('asks again after the server did not find the item or could not answer', async () => {
    fetchItemsByIds.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('offline')).mockResolvedValue([makeItem({ id: 'late', type: 'file' })]);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      fetchUnsynced(['late']);
      await settle();
    }
    expect(fetchItemsByIds).toHaveBeenCalledTimes(3);
    expect(useVisitedFoldersStore.getState().byId.late).toBeDefined();
  });
});

describe('rememberUnsynced', () => {
  it('keeps listed items the device does not sync, so no request follows for them', async () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'synced' })]);
    rememberUnsynced([makeItem({ id: 'synced' }), makeItem({ id: 'listed', type: 'file' })]);
    expect(Object.keys(useVisitedFoldersStore.getState().byId)).toEqual(['listed']);
    fetchUnsynced(['listed']);
    await settle();
    expect(fetchItemsByIds).not.toHaveBeenCalled();
  });
});
