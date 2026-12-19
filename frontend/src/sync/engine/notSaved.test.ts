/**
 * @file notSaved.test.ts
 * @description An item made offline that the server refuses stays on the device as "Not saved" with the server's reason, and
 * can be retried or discarded; nothing the user made is dropped silently.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '@/test-utils/fakeServer';
import { createClient, newItem, type TestClient } from '@/test-utils/syncHarness';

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

const refusal = { status: 400, message: 'Failed to create record.', data: { message: 'Failed to create record.', data: { name: { code: 'validation_invalid', message: 'That name is not allowed.' } } } };

async function refused(id = 'fresh') {
  await client.engine.load('w');
  await client.engine.recordItemChange('create', newItem(id, 'folder', 'Bad name'), {});
  vi.spyOn(server.itemsApi, 'createItem').mockRejectedValueOnce(refusal);
  await client.engine.processQueue('w');
}

describe('a create the server refuses', () => {
  it("keeps the item on the device with the server's reason, and says so", async () => {
    await refused();

    expect(await client.db.getLocalItem('fresh')).toMatchObject({ name: 'Bad name', _syncStatus: 'rejected', _rejection: 'That name is not allowed.' });
    expect(await client.engine.listNotSaved('w')).toEqual([{ id: 'fresh', name: 'Bad name', type: 'folder', reason: 'That name is not allowed.' }]);
    expect(client.events.some((e) => e.type === 'not-saved-changed')).toBe(true);
    expect(client.events.some((e) => e.type === 'sync-error')).toBe(true);
    expect(await client.db.getPendingCount('w')).toBe(0);
  });

  it('survives a reload of the sync set', async () => {
    await refused();
    await client.engine.load('w', { forceFullRefresh: true });
    expect(await client.db.getLocalItem('fresh')).toMatchObject({ _syncStatus: 'rejected' });
  });

  it('takes edits locally without queueing them', async () => {
    await refused();
    await client.engine.recordItemChange('update', { id: 'fresh', workspace: 'w', name: 'Better' }, { changedFields: ['name'] });

    expect(await client.db.getLocalItem('fresh')).toMatchObject({ name: 'Better', _syncStatus: 'rejected' });
    expect(await client.db.getPendingCount('w')).toBe(0);
  });

  it('sends the item again, as the device holds it now, on Retry', async () => {
    await refused();
    await client.engine.recordItemChange('update', { id: 'fresh', workspace: 'w', name: 'Better' }, { changedFields: ['name'] });

    await client.engine.retryNotSaved('fresh');
    await client.engine.processQueue('w');

    expect(server.items.get('fresh')?.name).toBe('Better');
    expect(await client.db.getLocalItem('fresh')).toMatchObject({ _syncStatus: 'synced' });
    expect(await client.engine.listNotSaved('w')).toEqual([]);
  });

  it('removes the item and what is inside it on Discard', async () => {
    await refused();
    await client.engine.recordItemChange('create', newItem('inner', 'folder', 'Inner', { parent: 'fresh', path: '/fresh/' }), {});
    // In a real session the child is refused after its parent; mark it the same way here.
    await client.db.offlineDb.items.update('inner', { _syncStatus: 'rejected', _rejection: 'No parent.' });

    await client.engine.discardNotSaved('fresh');

    expect(await client.db.getLocalItem('fresh')).toBeUndefined();
    expect(await client.db.getLocalItem('inner')).toBeUndefined();
    expect(server.items.has('fresh')).toBe(false);
    expect(await client.engine.listNotSaved('w')).toEqual([]);
  });
});
