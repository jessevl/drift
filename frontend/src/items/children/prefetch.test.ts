/**
 * @file prefetch.test.ts
 * @description Tests that hovering or focusing a folder loads its listing after 150 ms (the request its own view will make), that leaving cancels it, and that page folders are skipped.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const fetchListing = vi.fn();
vi.mock('@/api/listingApi', () => ({ fetchListing: (...args: unknown[]) => fetchListing(...args) }));
vi.mock('@/sync/engine', () => ({ syncEngine: { subscribe: () => () => undefined } }));
vi.mock('@/sync/adapter', () => ({}));

const { cancelPrefetch, HOVER_PREFETCH_MS, schedulePrefetch, viewOfFolder } = await import('./prefetch');
const { useDriveStore } = await import('@/stores/driveStore');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const folder = makeItem({ id: 'f1', type: 'folder', name: 'Trip' });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); // IndexedDB's fake needs the other timers
  fetchListing.mockReset();
  fetchListing.mockResolvedValue({ notModified: false, etag: 'e', items: [], nextCursor: null });
  useDriveStore.getState().reset();
  useItemsStore.getState().reset();
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
});
afterEach(() => vi.useRealTimers());

describe('schedulePrefetch', () => {
  it('loads the folder after the pointer has rested on it for 150 ms', async () => {
    schedulePrefetch(folder);
    await vi.advanceTimersByTimeAsync(HOVER_PREFETCH_MS - 1);
    expect(fetchListing).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(fetchListing).toHaveBeenCalledTimes(1));
    // With the sort and shape the folder's own view uses: the table (tiles, for its thumbnails) by name.
    expect(fetchListing.mock.calls[0]?.[0]).toMatchObject({ folder: 'f1', sort: 'name', dir: 'asc', shape: 'tiles' });
  });

  it('does nothing when the pointer leaves first', async () => {
    schedulePrefetch(folder);
    await vi.advanceTimersByTimeAsync(100);
    cancelPrefetch('f1');
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchListing).not.toHaveBeenCalled();
  });

  it('loads a listing that is already there only once', async () => {
    schedulePrefetch(folder);
    await vi.advanceTimersByTimeAsync(HOVER_PREFETCH_MS);
    await vi.waitFor(() => expect(fetchListing).toHaveBeenCalledTimes(1));
    schedulePrefetch(folder);
    await vi.advanceTimersByTimeAsync(HOVER_PREFETCH_MS);
    expect(fetchListing).toHaveBeenCalledTimes(1);
  });

  it('skips pages, files and page folders (they open as pages)', async () => {
    schedulePrefetch(makeItem({ id: 'p', type: 'page' }));
    schedulePrefetch(makeItem({ id: 'pf', type: 'folder', index: 'x' }));
    await vi.advanceTimersByTimeAsync(HOVER_PREFETCH_MS * 2);
    expect(fetchListing).not.toHaveBeenCalled();
  });
});

describe('viewOfFolder', () => {
  it("reads the folder's own view settings", () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'g', type: 'folder', viewSettings: { mode: 'grid', sort: { by: 'updated', dir: 'desc' } } })]);
    expect(viewOfFolder('g')).toMatchObject({ mode: 'grid', sort: { by: 'updated', dir: 'desc' } });
  });
});
