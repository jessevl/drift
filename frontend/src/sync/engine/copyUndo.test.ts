/**
 * @file copyUndo.test.ts
 * @description Undo of a copy: a copy still in the queue is dropped and never sent; one being sent is waited for
 * and its copies go to the trash; one the server made (inline or as a job) goes to the trash; a refused one leaves nothing.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '@/test-utils/fakeServer';
import { createClient, type TestClient } from '@/test-utils/syncHarness';
import type { Item } from '@/items/types';

let server: FakeServer;
let client: TestClient;

beforeEach(async () => {
  server = new FakeServer();
  client = await createClient(server);
  server.seed({ id: 'dest', workspace: 'w', type: 'folder', name: 'Dest' });
  server.seed({ id: 'page', workspace: 'w', type: 'page', name: 'Page.dpage' });
  await client.engine.load('w');
});

afterEach(() => {
  client.stop();
  vi.restoreAllMocks();
});

function setOnline(online: boolean) {
  client.setOnline(online);
  server.online = online;
}

const inDest = async () => (await client.db.getLocalItems('w')).filter((i) => i.parent === 'dest');
const deletes = () => client.events.filter((e) => e.type === 'items-changed' && (e.data as { action: string }).action === 'delete').map((e) => (e.data as { recordId: string }).recordId);

describe('undo a copy', () => {
  beforeEach(() => setOnline(false));

  it('drops a copy that was not sent: the temporaries go, nothing reaches the server', async () => {
    const copy = await client.engine.copyItems('w', ['page'], 'dest');
    await client.engine.recordItemChange('update', { id: copy.tempIds[0] ?? '', workspace: 'w', color: 'red' }, { changedFields: ['color'] });

    expect(await client.engine.undoCopy('w', copy)).toEqual(copy.tempIds);
    expect(await inDest()).toEqual([]);
    expect(deletes()).toEqual(copy.tempIds);
    expect(await client.db.getPendingCount('w')).toBe(0);

    setOnline(true);
    await client.engine.processQueue('w');
    expect(server.calls).toEqual([]);
  });

  it('trashes the copy the server made', async () => {
    const copy = await client.engine.copyItems('w', ['page'], 'dest');
    setOnline(true);
    await client.engine.processQueue('w');
    const [real] = await inDest();
    expect(real?.id).toMatch(/^srv/);

    const gone = await client.engine.undoCopy('w', copy);
    expect(gone).toContain(real?.id);
    expect(await inDest()).toEqual([]);
    await client.engine.processQueue('w');
    expect(server.calls).toEqual(['copyItems:page->dest', `trashItem:${real?.id ?? ''}`]);
  });

  it('waits for a copy being sent, hides it at once, then trashes what the server made', async () => {
    const copy = await client.engine.copyItems('w', ['page'], 'dest');
    setOnline(true);
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const original = server.itemsApi.copyItems;
    vi.spyOn(server.itemsApi, 'copyItems').mockImplementation(async (ids, target) => {
      await gate;
      return original(ids, target);
    });
    const sending = client.engine.processQueue('w');
    await vi.waitFor(() => expect(server.itemsApi.copyItems).toHaveBeenCalled());

    const undoing = client.engine.undoCopy('w', copy);
    await vi.waitFor(async () => expect(await inDest()).toEqual([]));
    release();
    await sending;
    const gone = await undoing;
    await client.engine.processQueue('w');

    const made = server.calls.find((call) => call.startsWith('trashItem:'))?.slice('trashItem:'.length);
    expect(made).toMatch(/^srv/);
    expect(gone).toEqual([...copy.tempIds, made]);
    expect(await inDest()).toEqual([]);
  });

  it('trashes the roots of a copy the server ran as a job', async () => {
    server.seed({ id: 'bigcopy', workspace: 'w', type: 'folder', name: 'Big', parent: 'dest' });
    vi.spyOn(server.itemsApi, 'copyItems').mockImplementation(async (_ids: string[], _target: string, onJob?: (roots: Promise<string[]>) => void): Promise<Item[]> => {
      onJob?.(Promise.resolve(['bigcopy']));
      return [];
    });
    const copy = await client.engine.copyItems('w', ['page'], 'dest');
    setOnline(true);
    await client.engine.processQueue('w');

    expect(await client.engine.undoCopy('w', copy)).toEqual([...copy.tempIds, 'bigcopy']);
    await client.engine.processQueue('w');
    expect(server.calls).toContain('trashItem:bigcopy');
  });

  it('leaves nothing to trash when the server refused the copy', async () => {
    vi.spyOn(server.itemsApi, 'copyItems').mockRejectedValue({ status: 400, message: 'refused' });
    const copy = await client.engine.copyItems('w', ['page'], 'dest');
    setOnline(true);
    await client.engine.processQueue('w');

    expect(await client.engine.undoCopy('w', copy)).toEqual(copy.tempIds);
    await client.engine.processQueue('w');
    expect(server.calls.some((call) => call.startsWith('trashItem:'))).toBe(false);
  });
});
