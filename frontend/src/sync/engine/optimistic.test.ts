/**
 * @file optimistic.test.ts
 * @description Copy, demote, restore and promote made offline show their effect on the device at once, reconcile with the
 * server's answer on replay, and roll back (with a `sync-error`) when the server refuses them.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '@/test-utils/fakeServer';
import { createClient, pageDoc, type TestClient } from '@/test-utils/syncHarness';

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

function goOffline() {
  client.setOnline(false);
  server.online = false;
}

function goOnline() {
  client.setOnline(true);
  server.online = true;
}

const names = async () => (await client.db.getLocalItems('w')).map((i) => `${i.parent || '/'}:${i.name}`).sort();
const rejection = { status: 400, message: 'refused' };

describe('copy offline', () => {
  async function seeded() {
    server.seed({ id: 'dest', workspace: 'w', type: 'folder', name: 'Dest' });
    server.seed({ id: 'page', workspace: 'w', type: 'page', name: 'Page.dpage', doc: JSON.parse(pageDoc({ b1: 'one' })) });
    server.seed({ id: 'inDest', workspace: 'w', type: 'page', name: 'Page.dpage', parent: 'dest' });
    await client.engine.load('w');
    await client.engine.ensureDoc('page');
    goOffline();
  }

  it('shows the copy at once under a free name, with its document', async () => {
    await seeded();
    await client.engine.copyItems('w', ['page'], 'dest');

    const copies = (await client.db.getLocalItems('w')).filter((i) => i.parent === 'dest' && i.id !== 'inDest');
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ name: 'Page (2).dpage', path: '/dest/', _syncStatus: 'synced' });
    expect((await client.db.getLocalDoc(copies[0]?.id ?? ''))?.doc).toContain('"one"');
    expect(client.events.some((e) => e.type === 'items-changed' && (e.data as { action: string }).action === 'create')).toBe(true);
    expect(server.calls).toEqual([]);
  });

  it('names the copy around the files the open listing shows, keeping the extension (D9)', async () => {
    await seeded();
    await client.engine.copyItems('w', ['page'], 'dest', [], ['Page (2).dpage', 'PAGE (3).dpage']);

    const copies = (await client.db.getLocalItems('w')).filter((i) => i.parent === 'dest' && i.id !== 'inDest');
    expect(copies[0]?.name).toBe('Page (4).dpage');
  });

  it('replaces the temporary copy with the server copy on replay and drops edits queued against it', async () => {
    await seeded();
    await client.engine.copyItems('w', ['page'], 'dest');
    const temp = (await client.db.getLocalItems('w')).find((i) => i.parent === 'dest' && i.id !== 'inDest');
    await client.engine.recordItemChange('update', { id: temp?.id ?? '', workspace: 'w', color: 'red' }, { changedFields: ['color'] });

    goOnline();
    await client.engine.processQueue('w');

    expect(await client.db.getLocalItem(temp?.id ?? '')).toBeUndefined();
    const real = (await client.db.getLocalItems('w')).filter((i) => i.parent === 'dest' && i.id !== 'inDest');
    expect(real.map((i) => i.id)).toEqual([expect.stringMatching(/^srv/)]);
    expect(server.calls).toEqual(['copyItems:page->dest']);
    expect(await client.db.getPendingCount('w')).toBe(0);
  });

  it('rolls the temporary copy back and raises sync-error when the server refuses', async () => {
    await seeded();
    await client.engine.copyItems('w', ['page'], 'dest');
    vi.spyOn(server.itemsApi, 'copyItems').mockRejectedValue(rejection);

    goOnline();
    await client.engine.processQueue('w');

    expect(await names()).toEqual(['/:Dest', '/:Page.dpage', 'dest:Page.dpage']);
    expect(client.events.some((e) => e.type === 'sync-error')).toBe(true);
    expect(await client.db.getPendingCount('w')).toBe(0);
  });
});

describe('promote offline', () => {
  async function seeded() {
    server.seed({ id: 'page', workspace: 'w', type: 'page', name: 'Page.dpage' });
    await client.engine.load('w');
    goOffline();
  }

  it('shows the folder and its index at once, also without a folder id from the caller', async () => {
    await seeded();
    await client.engine.promoteItem('w', 'page');

    const items = await client.db.getLocalItems('w');
    const folder = items.find((i) => i.type === 'folder');
    expect(folder).toMatchObject({ name: 'Page', index: 'page' });
    expect(items.find((i) => i.id === 'page')?.parent).toBe(folder?.id);
  });

  it('rolls back and raises sync-error when the server refuses', async () => {
    await seeded();
    await client.engine.promoteItem('w', 'page', 'newfolder0000001');
    vi.spyOn(server.itemsApi, 'promoteItem').mockRejectedValue(rejection);

    goOnline();
    await client.engine.processQueue('w');

    expect(await client.db.getLocalItem('newfolder0000001')).toBeUndefined();
    expect((await client.db.getLocalItem('page'))?.parent).toBe('');
    expect(client.events.some((e) => e.type === 'sync-error')).toBe(true);
  });
});

describe('demote offline', () => {
  async function seeded() {
    server.seed({ id: 'folder', workspace: 'w', type: 'folder', name: 'Page', index: 'page' });
    server.seed({ id: 'page', workspace: 'w', type: 'page', name: 'Page.dpage', parent: 'folder' });
    await client.engine.load('w');
    goOffline();
  }

  it('puts the page where the folder was at once and replays the demote', async () => {
    await seeded();
    await client.engine.demoteItem('w', 'folder');

    expect(await client.db.getLocalItem('folder')).toBeUndefined();
    expect(await client.db.getLocalItem('page')).toMatchObject({ parent: '', path: '/' });

    goOnline();
    await client.engine.processQueue('w');
    expect(server.calls).toEqual(['demoteItem:folder']);
    expect(await names()).toEqual(['/:Page.dpage']);
  });

  it('brings the folder back and raises sync-error when the server refuses', async () => {
    await seeded();
    await client.engine.demoteItem('w', 'folder');
    vi.spyOn(server.itemsApi, 'demoteItem').mockRejectedValue(rejection);

    goOnline();
    await client.engine.processQueue('w');

    expect(await client.db.getLocalItem('folder')).toBeDefined();
    expect((await client.db.getLocalItem('page'))?.parent).toBe('folder');
    expect(client.events.some((e) => e.type === 'sync-error')).toBe(true);
  });
});

describe('copy and restore of items the device does not keep', () => {
  it("shows a copy of a file at once from the caller's row, and the server's copy replaces it", async () => {
    server.seed({ id: 'dest', workspace: 'w', type: 'folder', name: 'Dest' });
    const file = server.seed({ id: 'photo', workspace: 'w', type: 'file', name: 'a.png', size: 10 });
    await client.engine.load('w');
    goOffline();

    await client.engine.copyItems('w', ['photo'], 'dest', [server.view(file)]);
    const shown = (await client.db.getLocalItems('w')).filter((i) => i.type === 'file');
    expect(shown.map((i) => `${i.parent}:${i.name}`)).toEqual(['dest:a.png']);

    goOnline();
    await client.engine.processQueue('w');
    expect(shown[0] && (await client.db.getLocalItem(shown[0].id))).toBeUndefined();
    expect(server.calls).toContain('copyItems:photo->dest');
  });

  it('fetches the row of an item it does not keep when online and the caller gave none', async () => {
    server.seed({ id: 'dest', workspace: 'w', type: 'folder', name: 'Dest' });
    server.seed({ id: 'photo', workspace: 'w', type: 'file', name: 'a.png', size: 10 });
    await client.engine.load('w');

    await client.engine.copyItems('w', ['photo'], 'dest');
    expect((await client.db.getLocalItems('w')).filter((i) => i.type === 'file')).toHaveLength(1);
  });

  it("shows an item trashed elsewhere back at once from the trash list's row", async () => {
    const page = server.seed({ id: 'gone', workspace: 'w', type: 'page', name: 'Gone.dpage', deleted: '2026-01-01 00:00:00.000Z' });
    await client.engine.load('w');
    expect(await client.db.getLocalItem('gone')).toBeUndefined();
    goOffline();

    await client.engine.restoreItem('w', 'gone', server.view(page));
    expect(await client.db.getLocalItem('gone')).toMatchObject({ name: 'Gone.dpage', deleted: '', _syncStatus: 'pending' });

    goOnline();
    await client.engine.processQueue('w');
    expect(server.calls).toContain('restoreItem:gone');
    expect(await client.db.getLocalItem('gone')).toMatchObject({ _syncStatus: 'synced' });
  });
});

describe('restore offline', () => {
  async function trashed() {
    server.seed({ id: 'folder', workspace: 'w', type: 'folder', name: 'F' });
    server.seed({ id: 'page', workspace: 'w', type: 'page', name: 'P.dpage', parent: 'folder' });
    await client.engine.load('w');
    goOffline();
    await client.engine.trashItem('w', 'folder');
  }

  it('brings back what this device trashed, before it replays', async () => {
    await trashed();
    expect(await names()).toEqual([]);

    await client.engine.restoreItem('w', 'folder');
    expect(await names()).toEqual(['/:F', 'folder:P.dpage']);

    goOnline();
    await client.engine.processQueue('w');
    expect(server.calls).toEqual(['trashItem:folder', 'restoreItem:folder']);
    expect(await names()).toEqual(['/:F', 'folder:P.dpage']);
  });

  it('removes the restored items again and raises sync-error when the server refuses', async () => {
    await trashed();
    await client.engine.restoreItem('w', 'folder');
    vi.spyOn(server.itemsApi, 'restoreItem').mockRejectedValue(rejection);

    goOnline();
    await client.engine.processQueue('w');

    expect(await client.db.getLocalItem('folder')).toBeUndefined();
    expect(client.events.some((e) => e.type === 'sync-error')).toBe(true);
  });
});
