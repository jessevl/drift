/**
 * @file itemsApi.test.ts
 * @description Tests the item API calls against a stubbed PocketBase client: listings name their fields and never ask for `doc`,
 * the sync-set filter is bound with parameters, request shapes of the structural endpoints, and the realtime subscriptions.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn();
const getFullList = vi.fn();
const getOne = vi.fn();
const create = vi.fn();
const update = vi.fn();
const subscribe = vi.fn();
const realtimeSubscribe = vi.fn();

vi.mock('./client', () => ({
  pb: {
    send: (...args: unknown[]) => send(...args),
    collection: () => ({
      getFullList: (...args: unknown[]) => getFullList(...args),
      getOne: (...args: unknown[]) => getOne(...args),
      create: (...args: unknown[]) => create(...args),
      update: (...args: unknown[]) => update(...args),
      subscribe: (...args: unknown[]) => subscribe(...args),
    }),
    realtime: { subscribe: (...args: unknown[]) => realtimeSubscribe(...args) },
  },
  safeFilter: (template: string, params: Record<string, string | number | boolean>) =>
    template.replace(/\{:(\w+)\}/g, (_, key: string) => JSON.stringify(params[key])),
}));

const api = await import('./itemsApi');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('listings', () => {
  it('never ask for the document and name their fields', async () => {
    getFullList.mockResolvedValue([]);
    await api.fetchSyncSet('w1');
    await api.fetchSyncSetSince('w1', '2026-01-01 00:00:00.000Z');
    await api.fetchSyncSetIds('w1');
    await api.fetchItemsByIds(['a', 'b']);

    expect(getFullList).toHaveBeenCalledTimes(4);
    for (const [options] of getFullList.mock.calls as Array<[{ fields: string }]>) {
      const fields = options.fields.split(',');
      expect(fields).not.toContain('doc');
      expect(fields).not.toContain('docText');
      expect(fields).not.toContain('previewStructured');
    }
    expect(api.ITEM_LIST_FIELDS.split(',')).toContain('nativeCount');
  });

  it('binds the sync-set filter: native types always, folders with native items or no bytes, nothing else', () => {
    const filter = api.syncSetFilter('w"1');
    expect(filter).toContain('workspace = "w\\"1"');
    expect(filter).toContain('type = "page"');
    expect(filter).toContain('type = "tasks"');
    expect(filter).toContain('type = "whiteboard"');
    expect(filter).toContain('(type = "folder" && (nativeCount > 0 || size = 0))');
    expect(filter).not.toContain('"file"');
  });

  it('asks for live items on a full load, and trashed ones too on a delta', async () => {
    getFullList.mockResolvedValue([]);
    await api.fetchSyncSet('w');
    await api.fetchSyncSetSince('w', 'T');
    const [full, delta] = getFullList.mock.calls.map((c) => (c[0] as { filter: string }).filter);
    expect(full).toContain("deleted = ''");
    expect(delta).not.toContain("deleted = ''");
    expect(delta).toContain('updated >= "T"');
  });

  it('strips the fields PocketBase adds to records', async () => {
    getFullList.mockResolvedValue([{ id: 'a', collectionId: 'x', collectionName: 'items', expand: {}, name: 'n' }]);
    expect(await api.fetchSyncSet('w')).toEqual([{ id: 'a', name: 'n', deleted: '', viewSettings: null }]);
  });

  it('fills in `deleted` and `viewSettings` for endpoint answers that omit them, so live items are never taken for trashed ones', async () => {
    send.mockResolvedValue({ item: { id: 'r', name: 'R.dpage' }, items: [{ id: 'm' }], folder: { id: 'f' }, index: { id: 'i' } });
    expect((await api.restoreItem('r')).deleted).toBe('');
    expect((await api.moveItems(['m'], 'root'))[0]).toMatchObject({ deleted: '', viewSettings: null });
    expect((await api.promoteItem('i')).folder.deleted).toBe('');
    expect((await api.demoteItem('f')).deleted).toBe('');
  });

  it('keeps the values it was given', async () => {
    getFullList.mockResolvedValue([{ id: 'a', deleted: '2026-01-01 00:00:00.000Z', viewSettings: { mode: 'list' } }]);
    expect(await api.fetchSyncSetSince('w', 'T')).toEqual([{ id: 'a', deleted: '2026-01-01 00:00:00.000Z', viewSettings: { mode: 'list' } }]);
  });

  it('fetches ids in chunks of 50', async () => {
    getFullList.mockResolvedValue([]);
    await api.fetchItemsByIds(Array.from({ length: 120 }, (_, i) => `id${i}`));
    expect(getFullList).toHaveBeenCalledTimes(3);
  });
});

describe('single items and documents', () => {
  it('returns null for a 404 and rethrows anything else', async () => {
    getOne.mockRejectedValueOnce({ status: 404 });
    expect(await api.fetchItem('x')).toBeNull();
    getOne.mockRejectedValueOnce({ status: 500 });
    await expect(api.fetchItem('x')).rejects.toEqual({ status: 500 });
  });

  it('returns the document as a JSON string, separate from the item', async () => {
    getOne.mockResolvedValue({ id: 'p', name: 'P.dpage', doc: { b1: { id: 'b1' } } });
    const result = await api.fetchItemDoc('p');
    expect(result?.item).toEqual({ id: 'p', name: 'P.dpage', deleted: '', viewSettings: null });
    expect(JSON.parse(result?.doc ?? '')).toEqual({ b1: { id: 'b1' } });
    expect(getOne.mock.calls[0]?.[1]).toEqual({ fields: `${api.ITEM_LIST_FIELDS},doc` });
  });

  it('fetches blocks in batches of 500 ids', async () => {
    send.mockResolvedValue({ blocks: { a: 1 } });
    await api.fetchBlocks('p', Array.from({ length: 600 }, (_, i) => `b${i}`));
    expect(send).toHaveBeenCalledTimes(2);
    expect((send.mock.calls[0]?.[1] as { query: { ids: string } }).query.ids.split(',')).toHaveLength(500);
  });
});

describe('writes', () => {
  it('create and update go through the record API and name their response fields', async () => {
    create.mockResolvedValue({ id: 'n' });
    update.mockResolvedValue({ id: 'n' });
    await api.createItem({ workspace: 'w', parent: '', name: 'A.dpage', type: 'page' });
    await api.updateItem('n', { name: 'B.dpage' });
    expect(create.mock.calls[0]?.[1]).toEqual({ fields: api.ITEM_LIST_FIELDS });
    expect(update.mock.calls[0]?.[1]).toEqual({ name: 'B.dpage' });
  });

  it('sends the structural operations to their endpoints', async () => {
    send.mockResolvedValue({ items: [], item: {}, folder: {}, index: {} });
    await api.moveItems(['a', 'b'], 'root', 'suffix');
    await api.copyItems(['a'], 'f');
    await api.trashItem('a');
    await api.restoreItem('a');
    await api.promoteItem('a');
    await api.nestItems('a', ['b'], 'folderfolder001');
    await api.demoteItem('a');
    await api.patchPage('p', { blocks: {}, deleted: ['x'] });
    await api.patchElements('w', { elements: {} });

    const calls = send.mock.calls.map(([path, options]) => [path, (options as { method?: string }).method]);
    expect(calls).toEqual([
      ['/api/items/move', 'POST'],
      ['/api/items/copy', 'POST'],
      ['/api/items/a', 'DELETE'],
      ['/api/items/a/restore', 'POST'],
      ['/api/items/a/promote', 'POST'],
      ['/api/items/a/nest', 'POST'],
      ['/api/items/a/demote', 'POST'],
      ['/api/items/p/patch', 'PATCH'],
      ['/api/items/w/elements', 'PATCH'],
    ]);
    expect((send.mock.calls[0]?.[1] as { body: unknown }).body).toEqual({ ids: ['a', 'b'], target: 'root', conflict: 'suffix' });
  });

  it('lists children with the query it was given, and the workspace only for the root', async () => {
    send.mockResolvedValue({ items: [{ id: 'c', collectionId: 'x' }], nextCursor: 'n' });
    const page = await api.fetchChildren('root', 'w', { sort: 'updated', dir: 'desc', limit: 50, types: ['page', 'tasks'] });
    expect(send.mock.calls[0]?.[0]).toBe('/api/folders/root/children');
    expect(send.mock.calls[0]?.[1]).toEqual({ query: { workspace: 'w', sort: 'updated', dir: 'desc', limit: 50, types: 'page,tasks' } });
    expect(page).toEqual({ items: [{ id: 'c', deleted: '', viewSettings: null }], nextCursor: 'n' });

    await api.fetchChildren('f1', 'w');
    expect(send.mock.calls[1]?.[1]).toEqual({ query: {} });
  });
});

describe('realtime', () => {
  it('turns item messages into events with the block information', async () => {
    const unsubscribe = vi.fn();
    subscribe.mockResolvedValue(unsubscribe);
    const events: unknown[] = [];
    const stop = api.subscribeToItems((e) => events.push(e));

    const callback = subscribe.mock.calls[0]?.[1] as (message: unknown) => void;
    callback({ action: 'update', record: { id: 'p', collectionName: 'items' }, changedBlockIds: ['b1'], deletedBlocks: ['b2'], blockOrders: { b3: 1 } });
    expect(events).toEqual([{ action: 'update', item: { id: 'p', deleted: '', viewSettings: null }, changedBlockIds: ['b1'], deletedBlocks: ['b2'], blockOrders: { b3: 1 } }]);

    stop();
    await Promise.resolve();
    await Promise.resolve();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it('subscribes to folder topics and reports the folder and change count', () => {
    realtimeSubscribe.mockResolvedValue(vi.fn());
    const events: unknown[] = [];
    api.subscribeToFolder('root:w1', (e) => events.push(e));
    expect(realtimeSubscribe.mock.calls[0]?.[0]).toBe('folders/root:w1');
    (realtimeSubscribe.mock.calls[0]?.[1] as (data: unknown) => void)({ folder: 'root:w1', changed: 17 });
    expect(events).toEqual([{ folder: 'root:w1', changed: 17 }]);
  });
});
