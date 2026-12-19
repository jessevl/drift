/**
 * @file partialCache.test.ts
 * @description Tests the first frame of a load whose device copy is a part of the workspace: a first load cut off by a reload
 * left some items and no sync record. Online, that copy is not drawn ahead of the server's set (Today's overdue strip would
 * arrive above the columns and push them down); offline, or when the server fails, it is.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '@/test-utils/fakeServer';
import { createClient, type TestClient } from '@/test-utils/syncHarness';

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

/** What a cut-off first load leaves: the items, none of the tasks, no sync record. */
async function cutOffFirstLoad(): Promise<void> {
  server.seed({ id: 'list', workspace: 'w', type: 'page', name: 'Home.dpage' });
  await client.engine.load('w');
  await client.db.offlineDb.syncMeta.clear();
  client.events.length = 0;
}

const bulkLoads = () => client.events.filter((e) => e.type === 'items-changed').length;

describe('a device copy left by a cut-off first load', () => {
  it('waits for the server online: one announcement, the whole set', async () => {
    await cutOffFirstLoad();
    await client.engine.load('w');
    expect(bulkLoads()).toBe(1);
    expect(client.events.at(-1)).toMatchObject({ type: 'data-loaded', data: { fromCache: false } });
  });

  it('is drawn when the server fails', async () => {
    await cutOffFirstLoad();
    server.online = false;
    const result = await client.engine.load('w');
    expect(result.fromCache).toBe(true);
    expect(client.events.map((e) => e.type)).toEqual(['tasks-changed', 'items-changed', 'data-loaded']);
  });

  it('is drawn at once after a finished load', async () => {
    server.seed({ id: 'list', workspace: 'w', type: 'page', name: 'Home.dpage' });
    await client.engine.load('w');
    client.events.length = 0;
    await client.engine.load('w');
    expect(bulkLoads()).toBe(2);
  });
});
