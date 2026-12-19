/**
 * @file realtime.test.ts
 * @description Tests the realtime side of the sync engine: folder watches (counted, resubscribed, stopped), the refresh after a reconnect, and merging what other devices
 * change, with a page patch fetched by block, local edits kept over remote ones, and other workspaces ignored.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '@/test-utils/fakeServer';
import { STRUCTURE_REFRESH_DELAY_MS } from '@/sync/engine/sseManager';
import { createClient, pageDoc, pageTexts, type TestClient } from '@/test-utils/syncHarness';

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

const eventsOf = (type: string) => client.events.filter((e) => e.type === type).map((e) => e.data);

describe('folder watches', () => {
  beforeEach(async () => {
    server.seed({ id: 'f1', workspace: 'w', type: 'folder', name: 'F1' });
    server.seed({ id: 'anchor', workspace: 'w', type: 'page', name: 'Anchor.dpage', parent: 'f1' });
    await client.engine.load('w');
  });

  it('subscribes to a folder only while the UI reports it open', async () => {
    client.engine.startRealtime();
    expect(server.folderListenerCount('f1')).toBe(0);

    client.engine.watchFolder('f1');
    expect(server.folderListenerCount('f1')).toBe(1);

    await server.itemsApi.createItem({ workspace: 'w', parent: 'f1', name: 'New.dpage', type: 'page' });
    await vi.waitFor(() => expect(eventsOf('folder-changed')).toEqual([{ folder: 'f1', changed: 1 }]));

    client.engine.unwatchFolder('f1');
    expect(server.folderListenerCount('f1')).toBe(0);
    await server.itemsApi.createItem({ workspace: 'w', parent: 'f1', name: 'Newer.dpage', type: 'page' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(eventsOf('folder-changed')).toHaveLength(1);
  });

  it('counts watches: the subscription ends with the last unwatch', () => {
    client.engine.startRealtime();
    client.engine.watchFolder('f1');
    client.engine.watchFolder('f1');
    expect(server.folderListenerCount('f1')).toBe(1);

    client.engine.unwatchFolder('f1');
    expect(server.folderListenerCount('f1')).toBe(1);
    client.engine.unwatchFolder('f1');
    expect(server.folderListenerCount('f1')).toBe(0);

    client.engine.unwatchFolder('f1'); // an extra unwatch does nothing
    expect(server.folderListenerCount('f1')).toBe(0);
  });

  it('names the workspace root by its own topic', async () => {
    client.engine.startRealtime();
    client.engine.watchFolder('root');
    expect(server.folderListenerCount('root:w')).toBe(1);

    await server.itemsApi.createItem({ workspace: 'w', parent: '', name: 'Top.dpage', type: 'page' });
    await vi.waitFor(() => expect(eventsOf('folder-changed')).toContainEqual({ folder: 'root', changed: 1 }));
  });

  it('subscribes to folders watched before realtime started, and again after a restart', () => {
    client.engine.watchFolder('f1');
    expect(server.folderListenerCount('f1')).toBe(0);

    client.engine.startRealtime();
    expect(server.folderListenerCount('f1')).toBe(1);

    client.engine.stopRealtime();
    expect(server.folderListenerCount('f1')).toBe(0);
    client.engine.startRealtime();
    expect(server.folderListenerCount('f1')).toBe(1);
  });
});

describe('reconnecting', () => {
  it('refreshes after the connection comes back: watched folders start over and missed changes arrive', async () => {
    server.seed({ id: 'f1', workspace: 'w', type: 'folder', name: 'F1' });
    server.seed({ id: 'anchor', workspace: 'w', type: 'page', name: 'Anchor.dpage', parent: 'f1' });
    await client.engine.load('w');
    client.engine.startRealtime();
    client.engine.watchFolder('f1');

    // A change made while the connection was down: seeding sends no realtime event.
    server.seed({ id: 'missed', workspace: 'w', type: 'page', name: 'Missed.dpage', parent: 'f1' });
    client.events.length = 0;
    server.reconnect();

    expect(eventsOf('folder-changed')).toEqual([{ folder: 'f1', changed: 0 }]);
    await vi.waitFor(async () => expect((await client.db.getLocalItems('w')).map((i) => i.id)).toContain('missed'));
  });
});

describe('structure changes made elsewhere', () => {
  it('drops an item another device trashed, and brings it back when restored, without watching its folder', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'Shared.dpage' });
    await client.engine.load('w');
    client.engine.startRealtime();
    const localIds = async () => (await client.db.getLocalItems('w')).map((i) => i.id);

    // Another device's trash: SQL on the server, no item event, only the workspace's structure signal.
    await server.itemsApi.trashItem('p');
    await vi.waitFor(async () => expect(await localIds()).not.toContain('p'), { timeout: STRUCTURE_REFRESH_DELAY_MS + 2000 });

    await server.itemsApi.restoreItem('p');
    await vi.waitFor(async () => expect(await localIds()).toContain('p'), { timeout: STRUCTURE_REFRESH_DELAY_MS + 2000 });
  });
});

describe('remote changes', () => {
  beforeEach(() => {
    client.engine.setWorkspace('w');
  });

  it('merges items created, renamed and deleted by other devices', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage' });
    await client.engine.load('w');
    client.engine.startRealtime();

    await server.itemsApi.createItem({ id: 'newOne', workspace: 'w', parent: '', name: 'New', type: 'page' });
    await vi.waitFor(async () => expect(await client.db.getLocalItem('newOne')).toMatchObject({ name: 'New.dpage', _syncStatus: 'synced' }));

    await server.itemsApi.updateItem('p', { name: 'Renamed.dpage' });
    await vi.waitFor(async () => expect((await client.db.getLocalItem('p'))?.name).toBe('Renamed.dpage'));
    expect(eventsOf('items-changed').some((d) => (d as { record?: { name: string } }).record?.name === 'Renamed.dpage')).toBe(true);

    server.items.delete('p');
    await client.engine.load('w'); // permanent deletion is seen by the id reconcile
    expect(await client.db.getLocalItem('p')).toBeUndefined();
  });

  it('ignores events of other workspaces and of files', async () => {
    await client.engine.load('w');
    client.engine.startRealtime();
    server.seed({ id: 'x', workspace: 'other', type: 'page', name: 'X.dpage' });
    await server.itemsApi.updateItem('x', { color: 'red' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await client.db.getLocalItem('x')).toBeUndefined();
  });

  it('applies a block patch by fetching just the changed blocks', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage', doc: JSON.parse(pageDoc({ b1: 'one', b2: 'two' })) });
    await client.engine.load('w');
    await client.engine.ensureDoc('p');
    client.engine.startRealtime();

    const fetchDoc = vi.spyOn(server.itemsApi, 'fetchItemDoc');
    const fetchBlocks = vi.spyOn(server.itemsApi, 'fetchBlocks');
    await server.itemsApi.patchPage('p', { blocks: { b2: JSON.parse(pageDoc({ b2: 'two changed' })).b2 } });

    await vi.waitFor(async () => expect(pageTexts((await client.db.getLocalDoc('p'))?.doc)).toEqual({ b1: 'one', b2: 'two changed' }));
    expect(fetchBlocks).toHaveBeenCalledWith('p', ['b2']);
    expect(fetchDoc).not.toHaveBeenCalled();
    expect(eventsOf('doc-changed')).toContainEqual({ id: 'p' });
  });

  it('takes a later remote edit of a block over a pending local one, and keeps the local edit of another block', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage', doc: JSON.parse(pageDoc({ b1: 'one', b2: 'two' })) });
    await client.engine.load('w');
    await client.engine.ensureDoc('p');
    client.setOnline(false);
    await client.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'local one', b2: 'local two' }) });
    await new Promise((resolve) => setTimeout(resolve, 5));
    client.engine.startRealtime();

    await server.itemsApi.patchPage('p', { blocks: { b1: JSON.parse(pageDoc({ b1: 'remote one' })).b1 } });
    // b1 was edited later elsewhere, b2 only here: both stand.
    await vi.waitFor(async () => expect(pageTexts((await client.db.getLocalDoc('p'))?.doc)).toEqual({ b1: 'remote one', b2: 'local two' }));

    client.setOnline(true);
    await client.engine.processQueue('w');
    expect(pageTexts(server.items.get('p')?.doc)).toEqual({ b1: 'remote one', b2: 'local two' });
  });

  it('lets the later of two edits to the same block win when they meet on reconnect', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage', doc: JSON.parse(pageDoc({ b1: 'one', b2: 'two' })) });
    await client.engine.load('w');
    await client.engine.ensureDoc('p');
    client.setOnline(false);

    await server.itemsApi.patchPage('p', { blocks: { b1: JSON.parse(pageDoc({ b1: 'remote earlier' })).b1 } });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await client.engine.recordItemChange('update', { id: 'p', workspace: 'w' }, { changedFields: ['doc'], doc: pageDoc({ b1: 'local later', b2: 'two' }) });

    client.setOnline(true);
    await client.engine.processQueue('w');
    expect(pageTexts(server.items.get('p')?.doc)).toEqual({ b1: 'local later', b2: 'two' });
    expect(pageTexts((await client.db.getLocalDoc('p'))?.doc)).toEqual({ b1: 'local later', b2: 'two' });
  });

  it('refetches a cached document when the item changed without block information', async () => {
    server.seed({ id: 'board', workspace: 'w', type: 'whiteboard', name: 'B.dboard', doc: { elements: { e1: { id: 'e1', version: 1, versionNonce: 1 } }, appState: {}, files: {} } });
    await client.engine.load('w');
    await client.engine.ensureDoc('board');
    client.engine.startRealtime();

    await server.itemsApi.patchElements('board', { elements: { e2: { id: 'e2', version: 1, versionNonce: 1 } } });
    await vi.waitFor(async () => {
      const doc = JSON.parse((await client.db.getLocalDoc('board'))?.doc ?? '{}') as { elements: object };
      expect(Object.keys(doc.elements).sort()).toEqual(['e1', 'e2']);
    });
  });

  it('hears about the first edit of a board that was opened empty', async () => {
    server.seed({ id: 'board', workspace: 'w', type: 'whiteboard', name: 'Empty.dboard' });
    await client.engine.load('w');
    expect((await client.engine.ensureDoc('board')).doc).toBeNull();
    client.engine.startRealtime();

    await server.itemsApi.patchElements('board', { elements: { e1: { id: 'e1', version: 1, versionNonce: 1 } } });
    await vi.waitFor(async () => {
      const doc = JSON.parse((await client.db.getLocalDoc('board'))?.doc ?? '{}') as { elements?: object };
      expect(Object.keys(doc.elements ?? {})).toEqual(['e1']);
    });
    await vi.waitFor(() => expect(eventsOf('doc-changed')).toContainEqual({ id: 'board' }));
  });

  it('merges task changes from other devices', async () => {
    server.seed({ id: 'list', workspace: 'w', type: 'tasks', name: 'L.dtasks' });
    await client.engine.load('w');
    client.engine.startRealtime();

    await server.tasksApi.createTask({ id: 't1', workspace: 'w', list: 'list', title: 'From elsewhere', completed: false });
    await vi.waitFor(async () => expect(await client.db.getLocalTask('t1')).toMatchObject({ title: 'From elsewhere' }));
    await server.tasksApi.updateTask('t1', { completed: true });
    await vi.waitFor(async () => expect((await client.db.getLocalTask('t1'))?.completed).toBe(true));
    await server.tasksApi.deleteTask('t1');
    await vi.waitFor(async () => expect(await client.db.getLocalTask('t1')).toBeUndefined());
  });

  it('keeps a task Undo made again while the echo of its delete is still on the way', async () => {
    server.seed({ id: 'list', workspace: 'w', type: 'tasks', name: 'L.dtasks' });
    server.seedTask({ id: 't1', workspace: 'w', list: 'list', title: 'Back again' });
    await client.engine.load('w');
    client.engine.startRealtime();
    client.setOnline(false);
    const task = { id: 't1', workspace: 'w', list: 'list', title: 'Back again', completed: false };
    await client.engine.recordTaskChange('delete', task);
    await client.engine.recordTaskChange('create', task);
    // The delete from another device (or our own, echoed late) arrives after the task was made again.
    await server.tasksApi.deleteTask('t1');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await client.db.getLocalTask('t1')).toMatchObject({ title: 'Back again' });
  });

  it('does not let the echo of its own push overwrite local state', async () => {
    server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'P.dpage' });
    await client.engine.load('w');
    client.engine.startRealtime();

    await client.engine.recordItemChange('update', { id: 'p', workspace: 'w', color: 'red' }, { changedFields: ['color'] });
    await client.engine.processQueue('w');
    await client.engine.recordItemChange('update', { id: 'p', workspace: 'w', color: 'blue' }, { changedFields: ['color'] });
    await new Promise((resolve) => setTimeout(resolve, 30)); // the echo of the first push arrives now
    expect((await client.db.getLocalItem('p'))?.color).toBe('blue');
  });
});
