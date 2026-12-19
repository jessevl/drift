/**
 * @file catchUp.test.ts
 * @description Tests the realtime catch-up: a change another device makes between this client's last fetch and the
 * server's confirmation of its subscriptions reaches the client (updates and deletes, items and tasks), a load started after
 * realtime fetches once the subscriptions are confirmed (one load, no extra), an older fetched version never replaces a
 * newer one realtime brought, and the delta reaches a little before the last sync point.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskRecord } from '@/api/taskRecordsApi';
import { FakeServer } from '@/test-utils/fakeServer';
import { createClient, type TestClient } from '@/test-utils/syncHarness';

let server: FakeServer;
let client: TestClient;

beforeEach(async () => {
  server = new FakeServer();
  client = await createClient(server);
  running = 0;
  client.engine.onServerLoads((count) => (running = count));
  server.seed({ id: 'list', workspace: 'w', type: 'tasks', name: 'List.dtasks' });
  server.seed({ id: 'p', workspace: 'w', type: 'page', name: 'Plan.dpage' });
  server.seedTask({ id: 't1', workspace: 'w', list: 'list', title: 'Buy milk' });
  server.seedTask({ id: 't2', workspace: 'w', list: 'list', title: 'Call Sam' });
});

afterEach(() => {
  client.stop();
  vi.restoreAllMocks();
});

const localTask = (id: string) => client.db.getLocalTask(id);
const localItem = (id: string) => client.db.getLocalItem(id);
const loadsBeforeFetch = () => (client.engine as unknown as { loadsBeforeFetch: number }).loadsBeforeFetch;
/** The number of loads bringing in the server's changes, as the engine last told the sync state. */
let running = 0;
const serverLoads = () => running;

describe('changes made between connect and confirm', () => {
  it('arrive once the subscriptions are confirmed, after a load that came first', async () => {
    await client.engine.load('w');
    server.holdSubscriptions();
    client.engine.startRealtime();

    // Another device, while this client's subscriptions are not confirmed yet: no event reaches it.
    await server.tasksApi.updateTask('t1', { completed: true });
    await server.itemsApi.updateItem('p', { name: 'Plan v2.dpage' });
    await server.tasksApi.deleteTask('t2');
    expect((await localTask('t1'))?.completed).toBe(false);

    server.confirmSubscriptions();
    await vi.waitFor(async () => expect((await localTask('t1'))?.completed).toBe(true));
    await vi.waitFor(async () => expect((await localItem('p'))?.name).toBe('Plan v2.dpage'));
    await vi.waitFor(async () => expect(await localTask('t2')).toBeUndefined());
    const announced = client.events.filter((e) => e.type === 'tasks-changed').at(-1)?.data as { records?: TaskRecord[] } | undefined;
    expect(announced?.records?.find((t) => t.id === 't1')?.completed).toBe(true);
  });

  it('are in the fetch of a load started after realtime, which waits for the confirmation; no second load follows', async () => {
    await client.engine.load('w');
    const deltas = vi.spyOn(server.tasksApi, 'fetchTasksSince');
    server.holdSubscriptions();
    client.engine.startRealtime();
    const loading = client.engine.load('w');
    expect(loadsBeforeFetch()).toBe(1);

    await server.tasksApi.updateTask('t1', { completed: true });
    await server.tasksApi.deleteTask('t2');
    expect(deltas).not.toHaveBeenCalled();

    server.confirmSubscriptions();
    await loading;
    expect((await localTask('t1'))?.completed).toBe(true);
    expect(await localTask('t2')).toBeUndefined();
    expect(loadsBeforeFetch()).toBe(0);
    expect(serverLoads()).toBe(0);
    expect(deltas).toHaveBeenCalledTimes(1);
  });

  it('start no second load when they are confirmed before the load reached its fetch', async () => {
    await client.engine.load('w');
    const deltas = vi.spyOn(server.tasksApi, 'fetchTasksSince');
    // Confirmed in the next microtask, while the load still reads the device's copy.
    client.engine.startRealtime();
    await client.engine.load('w');
    await server.tasksApi.updateTask('t1', { completed: true });
    await vi.waitFor(async () => expect((await localTask('t1'))?.completed).toBe(true));
    expect(serverLoads()).toBe(0);
    expect(deltas).toHaveBeenCalledTimes(1);
  });

  it('say Syncing until the held fetch has brought in the server changes, so the copy on screen is not taken for them', async () => {
    await client.engine.load('w');
    client.events.length = 0;
    server.holdSubscriptions();
    client.engine.startRealtime();
    const loading = client.engine.load('w');
    await vi.waitFor(() => expect(client.events.some((e) => e.type === 'tasks-changed')).toBe(true));
    expect(serverLoads()).toBe(1);

    server.confirmSubscriptions();
    await loading;
    expect(serverLoads()).toBe(0);
  });

  it('keep an edit made on this device while the fetch is held, through the fetch and the push', async () => {
    await client.engine.load('w');
    server.holdSubscriptions();
    client.engine.startRealtime();
    const loading = client.engine.load('w');
    // Another device moves the task in the gap; this one gives it a date while its fetch waits.
    await server.tasksApi.updateTask('t1', { title: 'Buy oat milk' });
    const local = await localTask('t1');
    if (!local) throw new Error('t1 is not on the device');
    await client.engine.recordTaskChange('update', { ...local, dueDate: '2026-12-13' }, ['dueDate']);

    server.confirmSubscriptions();
    await loading;
    expect(await localTask('t1')).toMatchObject({ dueDate: '2026-12-13', title: 'Buy oat milk' });
    await client.engine.processQueue('w');
    expect(server.tasks.get('t1')).toMatchObject({ dueDate: '2026-12-13', title: 'Buy oat milk' });
  });

  it('let folders watched before realtime started check their listings again once confirmed', async () => {
    server.seed({ id: 'f1', workspace: 'w', type: 'folder', name: 'F1' });
    await client.engine.load('w');
    client.engine.watchFolder('f1');
    server.holdSubscriptions();
    client.engine.startRealtime();
    expect(client.events.filter((e) => e.type === 'folder-changed')).toEqual([]);

    server.confirmSubscriptions();
    expect(client.events.filter((e) => e.type === 'folder-changed').map((e) => e.data)).toEqual([{ folder: 'f1', changed: 0 }]);
  });
});

describe('a load while realtime runs', () => {
  it('keeps the newer version realtime brought over the older one its fetch returned', async () => {
    await client.engine.load('w');
    client.engine.startRealtime();
    await client.engine.load('w');
    // The task is the newest record, so the next delta fetch returns it.
    await server.tasksApi.updateTask('t1', { title: 'Buy milk!' });
    await vi.waitFor(async () => expect((await localTask('t1'))?.title).toBe('Buy milk!'));
    await client.engine.load('w');

    // Hold the next delta fetch with the server's answer as it was when asked.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const fetchTasksSince = server.tasksApi.fetchTasksSince;
    let asked = false;
    vi.spyOn(server.tasksApi, 'fetchTasksSince').mockImplementation(async (workspace, since) => {
      const snapshot = await fetchTasksSince(workspace, since);
      asked = true;
      await held;
      return snapshot;
    });
    const stale = client.engine.load('w');
    await vi.waitFor(() => expect(asked).toBe(true));

    await server.tasksApi.updateTask('t1', { title: 'Buy oat milk' });
    await vi.waitFor(async () => expect((await localTask('t1'))?.title).toBe('Buy oat milk'));
    release();
    await stale;
    expect((await localTask('t1'))?.title).toBe('Buy oat milk');
  });

  it('fetches a record that became visible after the last sync point with an earlier time', async () => {
    await client.engine.load('w');
    const syncPoint = (await client.db.getSyncMeta('tasks', 'w'))?.lastServerTimestamp ?? '';
    const earlier = new Date(new Date(syncPoint.replace(' ', 'T')).getTime() - 500).toISOString().replace('T', ' ');
    // Its transaction committed after the fetch, though its `updated` is older than the newest record fetched.
    server.seedTask({ id: 't3', workspace: 'w', list: 'list', title: 'Late commit', updated: earlier });

    await client.engine.load('w');
    expect((await localTask('t3'))?.title).toBe('Late commit');
  });
});
