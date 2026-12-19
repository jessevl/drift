/**
 * @file driveStore.test.ts
 * @description Tests the drive store: synced and server rows merge without duplicates and in the sort order, paging stops at the end, errors can be retried, invalidation drops stale pages, and the engine's events are followed.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncEvent } from '@/sync/engine';
import { makeItem } from '@/test-utils/items';

// The server's answer: a page with the validator the server gave it, or `notModified`.
const fetchListing = vi.fn();
vi.mock('@/api/listingApi', () => ({ fetchListing: (...args: unknown[]) => fetchListing(...args) }));
const page = (items: unknown[], nextCursor: string | null = null, etag = 'e1') => ({ notModified: false, etag, items, nextCursor });

const listeners = new Set<(event: SyncEvent) => void>();
vi.mock('@/sync/engine', () => ({
  syncEngine: {
    subscribe: (listener: (event: SyncEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  },
}));
vi.mock('@/sync/adapter', () => ({}));

const { connectDriveStore, listingKey, LISTING_PAGE_SIZE, MEMORY_FOLDERS, mergeRows, needsFirstPage, useDriveStore } = await import('./driveStore');
const { readCachedListing, writeCachedListing, DISK_FOLDERS } = await import('./listingCache');
const { useItemsStore } = await import('./itemsStore');
const { snapshotOf } = await import('./selectors/tree');
const { useWorkspaceStore } = await import('./workspaceStore');

const NAME = { by: 'name', dir: 'asc' } as const;
const drive = () => useDriveStore.getState();
const ids = (rows: Array<{ item: { id: string } }>) => rows.map((r) => r.item.id);
const file = (id: string, name: string, over: Partial<ReturnType<typeof makeItem>> = {}) => makeItem({ id, type: 'file', name, parent: 'f', ...over });

beforeEach(() => {
  drive().reset();
  useItemsStore.getState().reset();
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  fetchListing.mockReset();
  listeners.clear();
});

describe('mergeRows', () => {
  it('removes duplicates by id, preferring the synced item, and keeps the sort order', () => {
    const synced = [makeItem({ id: 'p1', name: 'B.dpage', parent: 'f' }), makeItem({ id: 'p2', name: 'D.dpage', parent: 'f' })];
    const server = [file('x1', 'A.png'), file('p1', 'stale-B.dpage'), file('x2', 'C.png'), file('x1', 'A.png')];
    const rows = mergeRows(synced, server, 'f', snapshotOf(synced), NAME);

    expect(ids(rows)).toEqual(['x1', 'p1', 'x2', 'p2']);
    expect(rows.map((r) => r.synced)).toEqual([false, true, false, true]);
    expect(rows.find((r) => r.item.id === 'p1')?.item.name).toBe('B.dpage');
  });

  it('keeps folders first and follows other sorts', () => {
    const folder = makeItem({ id: 'sub', type: 'folder', name: 'Zed', parent: 'f' });
    const server = [file('a', 'a.png', { size: 5 }), file('b', 'b.png', { size: 9 })];
    expect(ids(mergeRows([folder], server, 'f', snapshotOf([folder]), NAME))).toEqual(['sub', 'a', 'b']);
    expect(ids(mergeRows([], server, 'f', snapshotOf([]), { by: 'size', dir: 'desc' }))).toEqual(['b', 'a']);
  });

  it('drops a server row whose synced version has left the folder, and trashed or hidden rows', () => {
    const moved = makeItem({ id: 'm', parent: 'elsewhere' });
    const server = [file('m', 'm.dpage'), file('t', 't.png', { deleted: '2026-01-01 00:00:00.000Z' }), file('h', '.DS_Store', { hidden: true }), file('ok', 'ok.png')];
    expect(ids(mergeRows([], server, 'f', snapshotOf([moved]), NAME))).toEqual(['ok']);
  });

  it('treats root and \'\' as the same folder', () => {
    const atRoot = makeItem({ id: 'r', parent: '' });
    expect(ids(mergeRows([], [file('r', 'r.dpage', { parent: '' })], 'root', snapshotOf([atRoot]), NAME))).toEqual(['r']);
    expect(ids(mergeRows([], [file('r', 'r.dpage', { parent: '' })], 'f', snapshotOf([atRoot]), NAME))).toEqual([]);
  });
});

describe('mergeRows at scale', () => {
  it('gives the same order as sorting everything, for a big synced set and a few pages', () => {
    const synced = Array.from({ length: 2000 }, (_, i) => makeItem({ id: `s${i}`, name: `n${String((i * 7) % 3000).padStart(4, '0')}.dpage`, parent: 'f' }));
    const server = Array.from({ length: 300 }, (_, i) => file(`x${i}`, `n${String((i * 11) % 3000).padStart(4, '0')}.png`));
    const rows = mergeRows(synced, server, 'f', snapshotOf(synced), NAME);
    const naive = [...synced, ...server].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    expect(rows.map((r) => r.item.name)).toEqual(naive.map((i) => i.name));
    expect(rows).toHaveLength(2300);
  });
});

describe('listing and paging', () => {
  it('shows the synced children before anything is fetched', () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'p', parent: 'f', name: 'P.dpage' })]);
    expect(drive().listing('f')).toEqual({ rows: [{ item: expect.objectContaining({ id: 'p' }), synced: true }], cursor: null, status: 'idle' });
  });

  it('pages through to the end and then stops asking', async () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'p', parent: 'f', name: 'M.dpage' })]);
    fetchListing
      .mockResolvedValueOnce(page([file('a', 'A.png'), file('z', 'Z.png')], 'c1'))
      .mockResolvedValueOnce(page([file('n', 'N.png'), file('z', 'Z.png')], null));

    await drive().loadMore('f');
    expect(drive().listing('f')).toMatchObject({ cursor: 'c1', status: 'idle' });
    expect(ids(drive().listing('f').rows)).toEqual(['a', 'p', 'z']);

    await drive().loadMore('f');
    expect(drive().listing('f')).toMatchObject({ cursor: null, status: 'done' });
    expect(ids(drive().listing('f').rows)).toEqual(['a', 'p', 'n', 'z']);

    await drive().loadMore('f');
    await drive().loadMore('f');
    expect(fetchListing).toHaveBeenCalledTimes(2);
    expect(fetchListing.mock.calls[0]?.[0]).toMatchObject({ folder: 'f', workspace: 'w', sort: 'name', dir: 'asc', limit: LISTING_PAGE_SIZE, cursor: undefined, shape: 'full' });
    expect(fetchListing.mock.calls[1]?.[0]).toMatchObject({ cursor: 'c1' });
  });

  it('asks for the workspace root as root, and for manual order as name', async () => {
    fetchListing.mockResolvedValue(page([], null));
    await drive().loadMore('', { by: 'order', dir: 'asc' });
    expect(fetchListing.mock.calls[0]?.[0]).toMatchObject({ folder: 'root', workspace: 'w', sort: 'name' });
  });

  it('keeps listings of different sorts apart', async () => {
    fetchListing.mockResolvedValue(page([file('a', 'A.png')], null));
    await drive().loadMore('f', NAME);
    expect(drive().listing('f', { by: 'size', dir: 'asc' }).status).toBe('idle');
    expect(Object.keys(drive().listings)).toEqual([listingKey('f', NAME)]);
  });

  it('does not start a second load while one is running', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    fetchListing.mockReturnValue(new Promise((r) => (resolve = r)));
    const first = drive().loadMore('f');
    const second = drive().loadMore('f');
    expect(drive().listing('f').status).toBe('loading');
    resolve(page([], null));
    await Promise.all([first, second]);
    expect(fetchListing).toHaveBeenCalledTimes(1);
  });

  it('records an error and allows a retry', async () => {
    fetchListing.mockRejectedValueOnce(new Error('offline'));
    await drive().loadMore('f');
    expect(drive().listing('f').status).toBe('error');
    expect(drive().listings[listingKey('f', NAME)]?.error).toBe('offline');

    fetchListing.mockResolvedValueOnce(page([file('a', 'A.png')], null));
    await drive().loadMore('f');
    expect(drive().listing('f')).toMatchObject({ status: 'done' });
  });

  it('does nothing without a workspace', async () => {
    useWorkspaceStore.setState({ currentWorkspaceId: null });
    await drive().loadMore('f');
    expect(fetchListing).not.toHaveBeenCalled();
  });
});

describe('invalidate and forget', () => {
  it('drops the pages of a folder in every sort, and ignores a response that arrives afterwards', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    fetchListing.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const loading = drive().loadMore('f');
    drive().invalidate('f');
    resolve(page([file('stale', 'stale.png')], null));
    await loading;
    expect(ids(drive().listing('f').rows)).toEqual([]);
    expect(drive().listing('f').status).toBe('idle');

    fetchListing.mockReset(); // the first request never went out: the invalidation came first
    fetchListing.mockResolvedValueOnce(page([file('fresh', 'fresh.png')], null));
    await drive().loadMore('f');
    expect(ids(drive().listing('f').rows)).toEqual(['fresh']);
  });

  it('keeps the rows listed while the fresh first page loads, then replaces them', async () => {
    fetchListing.mockResolvedValueOnce(page([file('old', 'old.png')], null));
    await drive().loadMore('f');
    drive().invalidate('f');
    expect(ids(drive().listing('f').rows)).toEqual(['old']);

    let resolve: (value: unknown) => void = () => undefined;
    fetchListing.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const loading = drive().loadMore('f');
    expect(ids(drive().listing('f').rows)).toEqual(['old']);
    resolve(page([file('new', 'new.png')], null));
    await loading;
    expect(ids(drive().listing('f').rows)).toEqual(['new']);
  });

  it('refreshes a listing that spans several pages to the same depth before replacing it, so rows never drop back to the first page', async () => {
    const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => file(`r${from + i}`, `f${String(from + i).padStart(4, '0')}.png`, { parent: 'deep' }));
    fetchListing.mockResolvedValueOnce(page(rows(0, LISTING_PAGE_SIZE), 'c1')).mockResolvedValueOnce(page(rows(LISTING_PAGE_SIZE, 50), null));
    await drive().loadMore('deep');
    await drive().loadMore('deep');
    expect(drive().listing('deep').rows).toHaveLength(LISTING_PAGE_SIZE + 50);

    drive().invalidate('deep');
    let resolveSecond: (value: unknown) => void = () => undefined;
    fetchListing.mockResolvedValueOnce(page(rows(0, LISTING_PAGE_SIZE), 'c1', 'e2')).mockReturnValueOnce(new Promise((r) => (resolveSecond = r)));
    const refreshing = drive().loadMore('deep');
    await vi.waitFor(() => expect(fetchListing).toHaveBeenCalledTimes(4));
    expect(drive().listing('deep').rows).toHaveLength(LISTING_PAGE_SIZE + 50); // the old rows stay until the whole depth is here
    resolveSecond(page(rows(LISTING_PAGE_SIZE, 51), null, 'e2'));
    await refreshing;
    expect(drive().listing('deep').rows).toHaveLength(LISTING_PAGE_SIZE + 51);
    expect(drive().listing('deep').status).toBe('done');
  });

  it('leaves other folders alone, and accepts root for the workspace root', async () => {
    fetchListing.mockResolvedValue(page([file('a', 'A.png', { parent: '' })], null));
    await drive().loadMore('');
    await drive().loadMore('other');
    drive().invalidate('root');
    expect(drive().listing('').status).toBe('idle');
    expect(drive().listing('other').status).toBe('done');
  });

  it('forgets an item in every listing', async () => {
    fetchListing.mockResolvedValue(page([file('a', 'A.png'), file('b', 'B.png')], null));
    await drive().loadMore('f');
    drive().forget('a');
    expect(ids(drive().listing('f').rows)).toEqual(['b']);
  });
});

describe('connectDriveStore', () => {
  it('invalidates a folder on its change event and forgets deleted items', async () => {
    fetchListing.mockResolvedValue(page([file('a', 'A.png'), file('b', 'B.png')], null));
    await drive().loadMore('f');
    const stop = connectDriveStore();
    const emit = (event: SyncEvent) => listeners.forEach((l) => l(event));

    emit({ type: 'items-changed', data: { action: 'delete', recordId: 'a' } });
    expect(ids(drive().listing('f').rows)).toEqual(['b']);

    emit({ type: 'folder-changed', data: { folder: 'f', changed: 3 } });
    // The rows stay listed until the fresh page replaces them, so nothing blanks under the pointer.
    expect(drive().listing('f').status).toBe('idle');
    expect(ids(drive().listing('f').rows)).toEqual(['b']);
    expect(needsFirstPage(drive().listings[listingKey('f', { by: 'name', dir: 'asc' })])).toBe(true);

    stop();
    expect(listeners.size).toBe(0);
  });
});

describe('needsFirstPage', () => {
  const listing = (patch: { rows?: ReturnType<typeof makeItem>[]; cursor?: string | null; status?: 'idle' | 'loading' | 'done' | 'error'; stale?: boolean }) => ({
    rows: [],
    cursor: null,
    status: 'idle' as const,
    generation: 0,
    ...patch,
  });

  it('holds before the first load and after an invalidation', () => {
    expect(needsFirstPage(undefined)).toBe(true);
    expect(needsFirstPage(listing({}))).toBe(true);
    expect(needsFirstPage(listing({ rows: [makeItem({ id: 'a' })], cursor: 'next', stale: true }))).toBe(true);
  });

  it('does not hold once a page arrived (even with more to come), while loading, at the end or after an error', () => {
    expect(needsFirstPage(listing({ rows: [makeItem({ id: 'a' })], cursor: 'next' }))).toBe(false);
    expect(needsFirstPage(listing({ status: 'loading' }))).toBe(false);
    expect(needsFirstPage(listing({ status: 'done' }))).toBe(false);
    expect(needsFirstPage(listing({ status: 'error' }))).toBe(false);
  });
});

describe('rows changed outside the engine', () => {
  const load = async () => {
    fetchListing.mockResolvedValue(page([file('x1', 'a.png'), file('x2', 'b.png')], null));
    await drive().loadMore('f');
  };

  it('patch replaces the row of an item in every cached listing', async () => {
    await load();
    drive().patch(file('x1', 'renamed.png'));
    expect(drive().listing('f').rows.map((r) => r.item.name)).toEqual(['b.png', 'renamed.png']);
  });

  it('adopt replaces an older version of a row the listing has', async () => {
    await load();
    drive().adopt(file('x1', 'newer.png'));
    expect(drive().listing('f').rows.map((r) => r.item.name)).toEqual(['b.png', 'newer.png']);
  });

  it('adopt adds a row the listing does not have, once', async () => {
    await load();
    const added = file('x3', 'c.png');
    drive().adopt(added);
    drive().adopt(added);
    expect(ids(drive().listing('f').rows)).toEqual(['x1', 'x2', 'x3']);
  });

  it('adopt leaves the listings of other folders alone', async () => {
    await load();
    drive().adopt(file('y1', 'elsewhere.png', { parent: 'other' }));
    expect(ids(drive().listing('f').rows)).toEqual(['x1', 'x2']);
  });

  it('keeps an item that left the sync set but still exists: its delete event carries the record', async () => {
    await load();
    const stop = connectDriveStore();
    const emit = (event: SyncEvent) => listeners.forEach((l) => l(event));
    // A folder the server confirmed without native items leaves the device's sync set; it still exists.
    const folder = makeItem({ id: 'new', type: 'folder', name: 'New folder', parent: 'f' });
    emit({ type: 'items-changed', data: { action: 'delete', recordId: 'new', record: folder } });
    expect(ids(drive().listing('f').rows)).toContain('new');
    // A real delete (no record) drops the row.
    emit({ type: 'items-changed', data: { action: 'delete', recordId: 'x1' } });
    expect(ids(drive().listing('f').rows)).not.toContain('x1');
    stop();
  });
});

describe('ETag revalidation', () => {
  const stale = (folder: string) => drive().listings[listingKey(folder, NAME)]?.stale;

  it("sends the first page's validator after a change and keeps every row on a 304", async () => {
    fetchListing.mockResolvedValueOnce(page([file('a', 'A.png')], 'c1', 'tag-1'));
    await drive().loadMore('f');
    fetchListing.mockResolvedValueOnce(page([file('b', 'B.png')], null, 'tag-1'));
    await drive().loadMore('f'); // page two
    drive().invalidate('f');
    expect(stale('f')).toBe(true);

    fetchListing.mockResolvedValueOnce({ notModified: true, etag: 'tag-1' });
    await drive().loadMore('f');
    expect(fetchListing.mock.calls[2]).toEqual([expect.objectContaining({ cursor: undefined }), 'tag-1']);
    expect(ids(drive().listing('f').rows)).toEqual(['a', 'b']);
    expect(stale('f')).toBe(false);
    expect(drive().listing('f').status).toBe('done');
  });

  it('replaces the rows with the fresh first page on a 200 and remembers the new validator', async () => {
    fetchListing.mockResolvedValueOnce(page([file('a', 'A.png'), file('b', 'B.png')], null, 'tag-1'));
    await drive().loadMore('f');
    drive().invalidate('f');
    fetchListing.mockResolvedValueOnce(page([file('a', 'A.png'), file('c', 'C.png')], 'next', 'tag-2'));
    await drive().loadMore('f');
    expect(ids(drive().listing('f').rows)).toEqual(['a', 'c']);
    expect(drive().listings[listingKey('f', NAME)]).toMatchObject({ etag: 'tag-2', cursor: 'next', stale: false });
  });

  it('revalidate() asks again even when the rows are fresh, with the validator', async () => {
    fetchListing.mockResolvedValueOnce(page([file('a', 'A.png')], null, 'tag-1'));
    await drive().loadMore('f');
    fetchListing.mockResolvedValueOnce({ notModified: true, etag: 'tag-1' });
    await drive().revalidate('f');
    expect(fetchListing).toHaveBeenCalledTimes(2);
    expect(fetchListing.mock.calls[1]?.[1]).toBe('tag-1');
    expect(ids(drive().listing('f').rows)).toEqual(['a']);
  });

  it('keeps the cached rows when the revalidation fails', async () => {
    fetchListing.mockResolvedValueOnce(page([file('a', 'A.png')], null, 'tag-1'));
    await drive().loadMore('f');
    fetchListing.mockRejectedValueOnce(new Error('offline'));
    await drive().revalidate('f');
    expect(drive().listing('f').status).toBe('error');
    expect(ids(drive().listing('f').rows)).toEqual(['a']);
  });
});

describe('views of a folder', () => {
  it('keeps shapes and filters apart and asks the server for them', async () => {
    fetchListing.mockResolvedValue(page([file('a', 'A.png')]));
    await drive().loadMore('f', NAME, { shape: 'tiles' });
    await drive().loadMore('f', NAME, { shape: 'tiles', filters: { kinds: ['image'] } });
    expect(Object.keys(drive().listings)).toHaveLength(2);
    expect(fetchListing.mock.calls[1]?.[0]).toMatchObject({ shape: 'tiles', filters: { kinds: ['image'] } });
    expect(listingKey('f', NAME)).toBe('f|name|asc');
  });
});

describe('the device cache', () => {
  it('shows the stored first page of a folder at once after a reload, then revalidates it', async () => {
    await writeCachedListing('w', 'f', 'name|asc', { rows: [file('c1', 'cached.png')], cursor: 'c-next', etag: 'tag-9' });
    let resolve: (value: unknown) => void = () => undefined;
    fetchListing.mockReturnValueOnce(new Promise((r) => (resolve = r)));
    const loading = drive().loadMore('f');
    await vi.waitFor(() => expect(ids(drive().listing('f').rows)).toEqual(['c1']));
    expect(drive().listing('f').status).toBe('loading');
    resolve({ notModified: true, etag: 'tag-9' });
    await loading;
    expect(fetchListing.mock.calls[0]?.[1]).toBe('tag-9');
    expect(ids(drive().listing('f').rows)).toEqual(['c1']);
    expect(drive().listing('f').cursor).toBe('c-next');
  });

  it('stores the first page a load returned', async () => {
    fetchListing.mockResolvedValueOnce(page([file('a', 'A.png')], 'n', 'tag-3'));
    await drive().loadMore('f');
    await vi.waitFor(async () => expect(await readCachedListing('w', 'f', 'name|asc')).toMatchObject({ etag: 'tag-3', cursor: 'n' }));
  });

  it('keeps a limited number of folders on the device, dropping the least recently used', async () => {
    const limit = 3;
    for (let i = 0; i < 5; i++) await writeCachedListing('w', `folder${i}`, 'name|asc', { rows: [], cursor: null, etag: 'x' }, limit);
    expect(await readCachedListing('w', 'folder0', 'name|asc')).toBeNull();
    expect(await readCachedListing('w', 'folder1', 'name|asc')).toBeNull();
    expect(await readCachedListing('w', 'folder4', 'name|asc')).not.toBeNull();
    expect(DISK_FOLDERS).toBe(500);
  });
});

describe('the memory cache', () => {
  it('keeps 50 folders and evicts the least recently used with all their views', async () => {
    fetchListing.mockResolvedValue(page([]));
    for (let i = 0; i < MEMORY_FOLDERS; i++) await drive().loadMore(`f${i}`);
    await drive().loadMore('f0'); // f0 is used again: f1 is now the oldest
    await drive().loadMore('f0', NAME, { shape: 'tiles' });
    await drive().loadMore('extra');
    const keys = Object.keys(drive().listings);
    expect(keys.some((k) => k.startsWith('f1|'))).toBe(false);
    expect(keys.some((k) => k.startsWith('f0|'))).toBe(true);
    expect(keys.some((k) => k.startsWith('extra|'))).toBe(true);
    expect(drive().recent).toHaveLength(MEMORY_FOLDERS);
  });
});

describe('prefetch', () => {
  it('loads a folder nobody shows, and leaves one that is already here alone', async () => {
    fetchListing.mockResolvedValue(page([file('a', 'A.png')]));
    await drive().prefetch('f');
    await drive().prefetch('f');
    expect(fetchListing).toHaveBeenCalledTimes(1);
    expect(ids(drive().listing('f').rows)).toEqual(['a']);
  });
});

describe('pending local items', () => {
  it('shows an item that is only on this device (queued, not yet sent) once, whatever the server returns', async () => {
    const pending = makeItem({ id: 'local', parent: 'f', name: 'Draft.dpage' });
    useItemsStore.getState().applyBulkLoad([pending]);
    fetchListing.mockResolvedValueOnce(page([file('a', 'A.png'), { ...pending, excerpt: 'from the server' }]));
    await drive().loadMore('f');
    const rows = drive().listing('f').rows;
    expect(ids(rows)).toEqual(['a', 'local']);
    expect(rows.find((r) => r.item.id === 'local')).toMatchObject({ synced: true, item: { name: 'Draft.dpage' } });
  });
});
