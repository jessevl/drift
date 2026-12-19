/**
 * @file engine.test.ts
 * @description Tests the sync engine end to end against a fake server and an in-memory IndexedDB: the sync set, documents on demand,
 * queued operations and their replay order, the server's answer after a move, folder watches, realtime merges, rejections.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '@/test-utils/fakeServer';
import { createClient, newItem, pageDoc, pageTexts, type TestClient } from '@/test-utils/syncHarness';

let server: FakeServer;
let client: TestClient;

beforeEach(async () => {
  server = new FakeServer();
  client = await createClient(server);
});

afterEach(() => {
  client.stop();
  vi.restoreAllMocks();
});

const localIds = async () => (await client.db.getLocalItems('w')).map((i) => i.id).sort();

describe('the sync set', () => {
  it('holds native items, folders with native items and tasks; nothing else', async () => {
    server.seed({ id: 'folderA', workspace: 'w', type: 'folder', name: 'A' });
    server.seed({ id: 'pageA', workspace: 'w', type: 'page', name: 'In A.dpage', parent: 'folderA', doc: JSON.parse(pageDoc({ b1: 'hi' })) });
    server.seed({ id: 'empty', workspace: 'w', type: 'folder', name: 'Empty' });
    server.seed({ id: 'lazy', workspace: 'w', type: 'folder', name: 'Photos' });
    server.seed({ id: 'photo', workspace: 'w', type: 'file', name: 'a.png', parent: 'lazy', size: 10 });
    server.seed({ id: 'list', workspace: 'w', type: 'tasks', name: 'List.dtasks' });
    server.seed({ id: 'board', workspace: 'w', type: 'whiteboard', name: 'Board.dboard' });
    server.seed({ id: 'gone', workspace: 'w', type: 'page', name: 'Gone.dpage', deleted: '2026-01-01 00:00:00.000Z' });
    server.seed({ id: 'other', workspace: 'other-workspace', type: 'page', name: 'Other.dpage' });
    server.seedTask({ id: 't1', workspace: 'w', list: 'list', title: 'Task' });

    const result = await client.engine.load('w');

    // An empty folder stays (a folder made on the device must not vanish); one that holds only files does not.
    expect(await localIds()).toEqual(['board', 'empty', 'folderA', 'list', 'pageA']);
    expect(result.items.map((i) => i.id).sort()).toEqual(['board', 'empty', 'folderA', 'list', 'pageA']);
    expect(result.tasks.map((t) => t.id)).toEqual(['t1']);
    expect(result.fromCache).toBe(false);
  });

  it('drops the rows of a load that a workspace switch overtook', async () => {
    server.seed({ id: 'slow', workspace: 'w', type: 'page', name: 'Slow.dpage' });
    server.seed({ id: 'fast', workspace: 'v', type: 'page', name: 'Fast.dpage' });
    // Hold the first workspace's fetch until the second workspace has loaded.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const fetchSyncSet = server.itemsApi.fetchSyncSet;
    vi.spyOn(server.itemsApi, 'fetchSyncSet').mockImplementation(async (workspace) => {
      if (workspace === 'w') await held;
      return fetchSyncSet(workspace);
    });

    const first = client.engine.load('w');
    await client.engine.load('v');
    client.events.length = 0;
    release();
    await first;

    const bulk = client.events.filter((e) => e.type === 'items-changed');
    expect(bulk).toEqual([]);
  });

  it('keeps documents out of the initial load and fetches them on demand', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage', doc: JSON.parse(pageDoc({ b1: 'hello' })) });
    await client.engine.load('w');
    expect(await client.db.getLocalDoc('p')).toBeUndefined();

    const opened = await client.engine.ensureDoc('p');
    expect(pageTexts(opened.doc ?? '{}')).toEqual({ b1: 'hello' });
    expect(opened.contentAvailableOffline).toBe(true);
    expect(opened.contentMayBeIncomplete).toBe(false);
    expect((await client.db.getLocalDoc('p'))?.doc).not.toBeNull();
  });

  it('does not fetch a document again when nobody changed it, and fetches it when somebody did', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage', doc: JSON.parse(pageDoc({ b1: 'v1' })) });
    await client.engine.load('w');
    await client.engine.ensureDoc('p');

    const fetchDoc = vi.spyOn(server.itemsApi, 'fetchItemDoc');
    await client.engine.ensureDoc('p');
    expect(fetchDoc).not.toHaveBeenCalled();

    await server.itemsApi.patchPage('p', { blocks: { b1: JSON.parse(pageDoc({ b1: 'v2' })).b1 } });
    const refreshed = await client.engine.ensureDoc('p');
    expect(fetchDoc).toHaveBeenCalledTimes(1);
    expect(pageTexts(refreshed.doc ?? '{}')).toEqual({ b1: 'v2' });
  });

  it('takes up a document fetched ahead of its view (a press on its link): one request, no second look', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage', doc: JSON.parse(pageDoc({ b1: 'v1' })) });
    await client.engine.load('w');
    const fetchDoc = vi.spyOn(server.itemsApi, 'fetchItemDoc');
    const fetchItem = vi.spyOn(server.itemsApi, 'fetchItem');

    client.engine.prefetchDoc('p');
    expect(fetchDoc).toHaveBeenCalledTimes(1);
    const opened = await client.engine.ensureDoc('p');
    expect(pageTexts(opened.doc ?? '{}')).toEqual({ b1: 'v1' });
    expect(fetchDoc).toHaveBeenCalledTimes(1);

    // Cached and unchanged: the early fetch answers whether it changed, so the light check is not sent either.
    client.engine.prefetchDoc('p');
    const again = await client.engine.ensureDoc('p');
    expect(pageTexts(again.doc ?? '{}')).toEqual({ b1: 'v1' });
    expect(fetchDoc).toHaveBeenCalledTimes(2);
    expect(fetchItem).not.toHaveBeenCalled();

    // Changed meanwhile: the early fetch brings the new text.
    await server.itemsApi.patchPage('p', { blocks: { b1: JSON.parse(pageDoc({ b1: 'v2' })).b1 } });
    client.engine.prefetchDoc('p');
    expect(pageTexts((await client.engine.ensureDoc('p')).doc ?? '{}')).toEqual({ b1: 'v2' });
  });

  it('keeps a document with changes not sent yet over one fetched ahead', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage', doc: JSON.parse(pageDoc({ b1: 'server' })) });
    await client.engine.load('w');
    await client.engine.ensureDoc('p');
    server.online = false;
    client.setOnline(false);
    await client.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'mine' }) });
    server.online = true;
    client.setOnline(true);

    client.engine.prefetchDoc('p');
    expect(pageTexts((await client.engine.ensureDoc('p')).doc ?? '{}')).toEqual({ b1: 'mine' });
  });

  it('serves the cached document offline', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage', doc: JSON.parse(pageDoc({ b1: 'cached' })) });
    await client.engine.load('w');
    await client.engine.ensureDoc('p');

    client.setOnline(false);
    server.online = false;
    const offline = await client.engine.ensureDoc('p');
    expect(pageTexts(offline.doc ?? '{}')).toEqual({ b1: 'cached' });
  });

  it('emits the cached state first, then the merged one, and falls back to the cache when the server fails', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage' });
    await client.engine.load('w');
    client.events.length = 0;

    server.online = false;
    const result = await client.engine.load('w');
    expect(result.fromCache).toBe(true);
    expect(result.items.map((i) => i.id)).toEqual(['p']);
    expect(client.events.map((e) => e.type)).toEqual(['tasks-changed', 'items-changed', 'data-loaded']);
  });

  it('loads only what changed on the next load, and drops items trashed or deleted elsewhere', async () => {
    server.seed({ id: 'keep', workspace: 'w', type: 'page', name: 'Keep.dpage' });
    server.seed({ id: 'trashed', workspace: 'w', type: 'page', name: 'Trashed.dpage' });
    server.seed({ id: 'purged', workspace: 'w', type: 'page', name: 'Purged.dpage' });
    await client.engine.load('w');
    expect(await localIds()).toEqual(['keep', 'purged', 'trashed']);

    await server.itemsApi.trashItem('trashed'); // no `updated` bump: only the id list reveals it
    server.items.delete('purged');
    server.seed({ id: 'fresh', workspace: 'w', type: 'page', name: 'Fresh.dpage' });
    const fetchAll = vi.spyOn(server.itemsApi, 'fetchSyncSet');
    await client.engine.load('w');

    expect(fetchAll).not.toHaveBeenCalled(); // a delta, not a full load
    expect(await localIds()).toEqual(['fresh', 'keep']);
  });

  it('brings back an item restored elsewhere, which a delta alone would miss', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage' });
    await client.engine.load('w');
    await server.itemsApi.trashItem('p');
    await client.engine.load('w');
    expect(await localIds()).toEqual([]);

    await server.itemsApi.restoreItem('p'); // `updated` unchanged
    await client.engine.load('w');
    expect(await localIds()).toEqual(['p']);
  });
});

describe('writing offline and replaying', () => {
  async function loadedOffline() {
    server.seed({ id: 'existing', workspace: 'w', type: 'page', name: 'Existing.dpage', doc: JSON.parse(pageDoc({ b1: 'one' })) });
    await client.engine.load('w');
    client.setOnline(false);
    server.online = false;
  }

  function goOnline() {
    client.setOnline(true);
    server.online = true;
  }

  it('replays queued moves and promotes in the order they were made', async () => {
    await loadedOffline();
    const e = client.engine;
    await e.recordItemChange('create', newItem('fold1', 'folder', 'Folder'), {});
    await e.recordItemChange('create', newItem('pageA', 'page', 'A.dpage'), { doc: pageDoc({ b1: 'a' }) });
    await e.moveItems('w', ['pageA'], 'fold1');
    await e.promoteItem('w', 'pageA');
    await e.moveItems('w', ['existing'], 'fold1');
    expect(await client.db.getPendingCount('w')).toBe(5);

    goOnline();
    await e.processQueue('w');

    expect(server.calls).toEqual(['createItem:fold1', 'createItem:pageA', 'moveItems:pageA->fold1', expect.stringMatching(/^promoteItem:pageA=>\w+$/), 'moveItems:existing->fold1']);
    expect(await client.db.getPendingCount('w')).toBe(0);
  });

  it('promotes a page offline into a folder with a chosen id, takes a new page inside it, and replays in that order', async () => {
    await loadedOffline();
    const e = client.engine;
    await e.promoteItem('w', 'existing', 'chosenfolder001');

    // The folder and the index are on the device at once.
    const folder = await client.db.getLocalItem('chosenfolder001');
    const index = await client.db.getLocalItem('existing');
    expect(folder).toMatchObject({ type: 'folder', name: 'Existing', index: 'existing', parent: '' });
    expect(index).toMatchObject({ parent: 'chosenfolder001', name: 'Existing.dpage' });

    await e.recordItemChange('create', { ...newItem('sub1', 'page', 'Sub.dpage'), parent: 'chosenfolder001' }, { doc: pageDoc({ b1: 'sub' }) });
    goOnline();
    await e.processQueue('w');

    expect(server.calls).toEqual(['promoteItem:existing=>chosenfolder001', 'createItem:sub1']);
    expect(await client.db.getPendingCount('w')).toBe(0);
    expect((await client.db.getLocalItem('chosenfolder001'))?.index).toBe('existing');
    expect((await client.db.getLocalItem('sub1'))?.parent).toBe('chosenfolder001');
  });

  it('replays a drop of pages onto a plain page as one nest operation', async () => {
    server.seed({ id: 'dropped', workspace: 'w', type: 'page', name: 'Dropped.dpage', doc: JSON.parse(pageDoc({ b1: 'd' })) });
    await loadedOffline();
    const e = client.engine;
    await e.nestItems('w', 'existing', ['dropped'], 'nestfolder00001');

    // Both changes are on the device at once, as a single queued operation.
    expect(await client.db.getLocalItem('nestfolder00001')).toMatchObject({ type: 'folder', index: 'existing' });
    expect(await client.db.getLocalItem('dropped')).toMatchObject({ parent: 'nestfolder00001' });
    expect(await client.db.getPendingCount('w')).toBe(1);

    goOnline();
    await e.processQueue('w');

    expect(server.calls).toEqual(['nestItems:existing=>nestfolder00001:dropped']);
    expect(await client.db.getPendingCount('w')).toBe(0);
  });

  it('pushes an operation queued while a run is in flight, without another trigger', async () => {
    await loadedOffline();
    const e = client.engine;
    await e.recordItemChange('create', newItem('fold1', 'folder', 'New folder'), {});
    goOnline();

    // The rename is queued behind the create while the create is being pushed: the run's snapshot does not hold it, and the
    // processQueue call that a local change makes returns at the "already running" guard.
    const run = e.processQueue('w');
    await e.recordItemChange('update', { id: 'fold1', workspace: 'w', name: 'Renamed' }, { changedFields: ['name'] });
    await run;

    expect(server.calls).toEqual(['createItem:fold1', 'updateItem:fold1:name']);
    expect(await client.db.getPendingCount('w')).toBe(0);
  });

  it('merges the server answer after a move: the name it chose and the path it computed', async () => {
    server.seed({ id: 'fold', workspace: 'w', type: 'folder', name: 'Folder' });
    server.seed({ id: 'taken', workspace: 'w', type: 'page', name: 'Notes.dpage', parent: 'fold' });
    server.seed({ id: 'mine', workspace: 'w', type: 'page', name: 'Notes.dpage' });
    await client.engine.load('w');

    await client.engine.moveItems('w', ['mine'], 'fold');
    const optimistic = await client.db.getLocalItem('mine');
    expect(optimistic).toMatchObject({ parent: 'fold', name: 'Notes.dpage', _syncStatus: 'pending' });

    await client.engine.processQueue('w');
    const settled = await client.db.getLocalItem('mine');
    expect(settled).toMatchObject({ parent: 'fold', name: 'Notes (2).dpage', path: '/fold/', _syncStatus: 'synced' });
  });

  it('moves a folder and rewrites the paths below it locally', async () => {
    server.seed({ id: 'dest', workspace: 'w', type: 'folder', name: 'Dest' });
    server.seed({ id: 'src', workspace: 'w', type: 'folder', name: 'Src' });
    server.seed({ id: 'deep', workspace: 'w', type: 'page', name: 'Deep.dpage', parent: 'src' });
    server.seed({ id: 'keepDest', workspace: 'w', type: 'page', name: 'K.dpage', parent: 'dest' });
    await client.engine.load('w');
    expect((await client.db.getLocalItem('deep'))?.path).toBe('/src/');

    await client.engine.moveItems('w', ['src'], 'dest');
    expect((await client.db.getLocalItem('deep'))?.path).toBe('/dest/src/');
    await client.engine.processQueue('w');
    expect((await client.db.getLocalItem('deep'))?.path).toBe('/dest/src/');
    expect(server.items.get('deep')?.path).toBe('/dest/src/');
  });

  it('works through the whole offline scenario and ends with server and device in agreement', async () => {
    await loadedOffline();
    server.seed({ id: 'doomed', workspace: 'w', type: 'page', name: 'Doomed.dpage' });
    server.seed({ id: 'dest', workspace: 'w', type: 'folder', name: 'Dest' });
    server.seed({ id: 'anchor', workspace: 'w', type: 'page', name: 'Anchor.dpage', parent: 'dest' });
    // Seeded while "offline": the device learns of them below.
    goOnline();
    await client.engine.load('w');
    client.setOnline(false);
    server.online = false;
    const e = client.engine;

    // Create a page, edit its blocks, move it into a folder, trash another item.
    await e.recordItemChange('create', newItem('fresh', 'page', 'Fresh.dpage'), { doc: pageDoc({ b1: 'first', b2: 'second' }) });
    await e.recordItemChange('update', { id: 'fresh', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'first edited', b2: 'second', b3: 'third' }) });
    await e.moveItems('w', ['fresh'], 'dest');
    await e.trashItem('w', 'doomed');

    expect((await localIds())).not.toContain('doomed');
    expect((await client.db.getLocalItem('fresh'))?.parent).toBe('dest');

    goOnline();
    await e.processQueue('w');

    const onServer = server.items.get('fresh');
    expect(onServer).toMatchObject({ parent: 'dest', name: 'Fresh.dpage' });
    expect(pageTexts(onServer?.doc)).toEqual({ b1: 'first edited', b2: 'second', b3: 'third' });
    expect(server.items.get('doomed')?.deleted).not.toBe('');

    const local = await client.db.getLocalItem('fresh');
    expect(local).toMatchObject({ parent: 'dest', name: 'Fresh.dpage', _syncStatus: 'synced' });
    expect(pageTexts((await client.db.getLocalDoc('fresh'))?.doc)).toEqual({ b1: 'first edited', b2: 'second', b3: 'third' });
    expect(await client.db.getLocalItem('doomed')).toBeUndefined();
    expect(await client.db.getPendingCount('w')).toBe(0);
  });

  it('sends one block patch for several edits and only the blocks that changed', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage', doc: JSON.parse(pageDoc({ b1: 'one', b2: 'two' })) });
    await client.engine.load('w');
    await client.engine.ensureDoc('p');

    await client.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'one changed', b2: 'two' }) });
    const patch = vi.spyOn(server.itemsApi, 'patchPage');
    await client.engine.processQueue('w');

    expect(patch).toHaveBeenCalledTimes(1);
    expect(Object.keys((patch.mock.calls[0]?.[1] as { blocks: object }).blocks)).toEqual(['b1']);
    expect(pageTexts(server.items.get('p')?.doc)).toEqual({ b1: 'one changed', b2: 'two' });
  });

  it('keeps the server name when a rename clashes, and reports it', async () => {
    server.seed({ id: 'a', workspace: 'w', type: 'page', name: 'A.dpage' });
    server.seed({ id: 'b', workspace: 'w', type: 'page', name: 'B.dpage' });
    await client.engine.load('w');

    await client.engine.recordItemChange('update', { id: 'b', workspace: 'w', name: 'A.dpage' }, { changedFields: ['name'] });
    await client.engine.processQueue('w');

    expect(server.items.get('b')?.name).toBe('B.dpage');
    expect((await client.db.getLocalItem('b'))?.name).toBe('B.dpage');
    expect(client.events.some((e) => e.type === 'sync-error')).toBe(true);
    expect(await client.db.getPendingCount('w')).toBe(0);
  });

  it('drops an operation the server rejects for good and refreshes the item, without blocking the rest', async () => {
    server.seed({ id: 'a', workspace: 'w', type: 'page', name: 'A.dpage' });
    server.seed({ id: 'b', workspace: 'w', type: 'page', name: 'B.dpage' });
    await client.engine.load('w');

    await client.engine.moveItems('w', ['a'], 'does-not-exist'); // 400
    await client.engine.recordItemChange('update', { id: 'b', workspace: 'w', color: 'red' }, { changedFields: ['color'] });
    await client.engine.processQueue('w');

    expect(server.items.get('b')?.color).toBe('red');
    expect(await client.db.getPendingCount('w')).toBe(0);
    expect((await client.db.getLocalItem('a'))?.parent).toBe(''); // back to the server's state
    expect(client.events.some((e) => e.type === 'sync-error')).toBe(true);
  });

  it('pauses the queue on a network error and keeps the order when it resumes', async () => {
    server.seed({ id: 'a', workspace: 'w', type: 'page', name: 'A.dpage' });
    await client.engine.load('w');
    await client.engine.recordItemChange('update', { id: 'a', workspace: 'w', color: 'red' }, { changedFields: ['color'] });
    await client.engine.recordItemChange('update', { id: 'a', workspace: 'w', icon: 'star' }, { changedFields: ['icon'] });

    server.online = false;
    await client.engine.processQueue('w');
    expect(server.calls).toEqual([]);
    expect(await client.db.getPendingCount('w')).toBe(2);
    const [first] = await client.db.getPendingOperations('w');
    expect(first).toBeUndefined(); // the first operation waits out its backoff, so none may overtake it

    // The backoff passes.
    await client.db.offlineDb.syncQueue.toCollection().modify({ retryAfter: 0 });
    server.online = true;
    await client.engine.processQueue('w');
    expect(server.calls).toEqual(['updateItem:a:color', 'updateItem:a:icon']);
  });

  it('trashing an item takes the items below it off the device', async () => {
    server.seed({ id: 'f', workspace: 'w', type: 'folder', name: 'F' });
    server.seed({ id: 'inside', workspace: 'w', type: 'page', name: 'I.dpage', parent: 'f' });
    await client.engine.load('w');
    await client.engine.trashItem('w', 'f');
    expect(await localIds()).toEqual([]);
    await client.engine.processQueue('w');
    expect(server.items.get('inside')?.deleted).not.toBe('');
    expect(await client.db.getLocalItem('f')).toBeUndefined();
  });

  it('creates an item again from the device when the server lost it', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage' });
    await client.engine.load('w');
    server.items.delete('p');
    await client.engine.recordItemChange('update', { id: 'p', workspace: 'w', color: 'red' }, { changedFields: ['color'] });
    await client.engine.processQueue('w');
    expect(server.items.get('p')?.color).toBe('red');
  });
});

describe('tasks', () => {
  it('creates, completes and deletes tasks offline and replays them', async () => {
    server.seed({ id: 'list', workspace: 'w', type: 'tasks', name: 'L.dtasks' });
    await client.engine.load('w');
    client.setOnline(false);

    const task = { id: 't1', workspace: 'w', list: 'list', title: 'Write', completed: false };
    await client.engine.recordTaskChange('create', task);
    await client.engine.recordTaskChange('update', { ...task, completed: true }, ['completed']);
    await client.engine.recordTaskChange('create', { ...task, id: 't2', title: 'Doomed' });
    await client.engine.recordTaskChange('delete', { ...task, id: 't2', title: 'Doomed' });

    client.setOnline(true);
    await client.engine.processQueue('w');

    expect(server.tasks.get('t1')).toMatchObject({ title: 'Write', completed: true });
    expect(server.tasks.has('t2')).toBe(false);
    // A task created and deleted while offline never reaches the server.
    expect(server.calls).toEqual(['createTask:t1', 'updateTask:t1:completed']);
    expect((await client.db.getLocalTasks('w')).map((t) => t.id)).toEqual(['t1']);
  });

  it('sends only the fields that changed, so other devices\' edits to other fields are not overwritten', async () => {
    server.seed({ id: 'list', workspace: 'w', type: 'tasks', name: 'L.dtasks' });
    server.seedTask({ id: 't1', workspace: 'w', list: 'list', title: 'Write' });
    await client.engine.load('w');

    const onServer = server.tasks.get('t1');
    if (!onServer) throw new Error('seeded task missing');
    onServer.title = 'Renamed elsewhere';
    await client.engine.recordTaskChange('update', { ...onServer, title: 'Write', completed: true }, ['completed']);
    await client.engine.processQueue('w');

    expect(server.tasks.get('t1')).toMatchObject({ title: 'Renamed elsewhere', completed: true });
  });
});

describe('quick successive task updates', () => {
  it('keeps both: an update merges onto the stored task, not onto a copy read earlier', async () => {
    server.seed({ id: 'list', workspace: 'w', type: 'tasks', name: 'L.tasks' });
    server.seedTask({ id: 't1', workspace: 'w', list: 'list', title: 'Write', completed: false, description: 'x' });
    await client.engine.load('w');

    // Completing a recurring task updates `completed`, then `description` right behind it, without waiting.
    await Promise.all([
      client.engine.recordTaskChange('update', { id: 't1', workspace: 'w', completed: true }, ['completed']),
      client.engine.recordTaskChange('update', { id: 't1', workspace: 'w', description: 'y' }, ['description']),
    ]);
    await client.engine.processQueue('w');

    expect(server.tasks.get('t1')).toMatchObject({ completed: true, description: 'y' });
    expect((await client.db.getLocalTasks('w'))[0]).toMatchObject({ completed: true, description: 'y' });
  });
});

describe('items that leave the sync set', () => {
  const deleteEvents = () => client.events.filter((e) => e.type === 'items-changed' && (e.data as { action: string }).action === 'delete').map((e) => e.data as { recordId: string; record?: { id: string; name: string } });

  /** Makes the next create of a folder come back holding a file, as if somebody uploaded into it meanwhile. */
  const fillAfterCreate = () => {
    const createItem = server.itemsApi.createItem;
    vi.spyOn(server.itemsApi, 'createItem').mockImplementation(async (data) => {
      const created = await createItem(data);
      server.seed({ id: 'upload', workspace: 'w', type: 'file', name: 'a.png', parent: created.id, size: 10 });
      return server.view(server.items.get(created.id) as never);
    });
  };

  it('keeps a new empty folder on the device once the server confirms it', async () => {
    await client.engine.load('w');
    await client.engine.recordItemChange('create', newItem('fresh', 'folder', 'New folder'), {});
    client.events.length = 0;

    await client.engine.processQueue('w');
    await vi.waitFor(async () => expect(await client.db.getLocalItem('fresh')).toMatchObject({ name: 'New folder', _syncStatus: 'synced' }));
    expect(deleteEvents()).toEqual([]);
    // A reload (which reconciles ids) does not drop it either.
    await client.engine.load('w', { forceFullRefresh: true });
    expect(await client.db.getLocalItem('fresh')).toBeDefined();
  });

  it('tells the views a folder that left the sync set still exists once the server confirms it (so its listing keeps the row)', async () => {
    fillAfterCreate();
    await client.engine.load('w');
    await client.engine.recordItemChange('create', newItem('fresh', 'folder', 'New folder'), {});
    client.events.length = 0;

    await client.engine.processQueue('w');

    // The folder now holds a file and no native items, so the device stops syncing it...
    expect(await client.db.getLocalItem('fresh')).toBeUndefined();
    // ...but it was not deleted: the event carries the record for the drive store to adopt.
    expect(deleteEvents()).toEqual([expect.objectContaining({ recordId: 'fresh', record: expect.objectContaining({ id: 'fresh', name: 'New folder' }) })]);
  });

  it('keeps the local copy until the changes queued behind the create are pushed: a rename made while the create is in flight is not lost', async () => {
    await client.engine.load('w');
    await client.engine.recordItemChange('create', newItem('fresh', 'folder', 'New folder'), {});
    // The create is on its way to the server when the user renames the folder.
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const createItem = server.itemsApi.createItem;
    vi.spyOn(server.itemsApi, 'createItem').mockImplementation(async (data) => {
      const created = await createItem(data);
      server.seed({ id: 'upload', workspace: 'w', type: 'file', name: 'a.png', parent: created.id, size: 10 });
      await gate;
      return server.view(server.items.get(created.id) as never);
    });
    const flushing = client.engine.processQueue('w');
    await vi.waitFor(() => expect(server.items.has('fresh')).toBe(true));
    await client.engine.recordItemChange('update', { id: 'fresh', workspace: 'w', name: 'Renamed' }, { changedFields: ['name'] });
    release();
    await flushing;
    await client.engine.processQueue('w');

    expect(server.items.get('fresh')?.name).toBe('Renamed');
    expect(await client.db.getLocalItem('fresh')).toBeUndefined();
    // The last event says the folder still exists, under its new name.
    expect(deleteEvents().at(-1)).toMatchObject({ recordId: 'fresh', record: { name: 'Renamed' } });
  });

  it('sends no record when an item is trashed', async () => {
    server.seed({ id: 'doc', workspace: 'w', type: 'page', name: 'Doc.dpage' });
    await client.engine.load('w');
    client.events.length = 0;

    await client.engine.trashItem('w', 'doc');
    await client.engine.processQueue('w');

    expect(deleteEvents().length).toBeGreaterThan(0);
    expect(deleteEvents().every((event) => event.record === undefined)).toBe(true);
  });
});
