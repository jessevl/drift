/**
 * @file folderReady.test.ts
 * @description Tests that an upload waits for a folder that is still in the sync queue, and only for that.
 * Used by: Vitest.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { folderReady } from './folderReady';
import { dequeueOperation, offlineDb, queueOperation } from './offlineDb';

const queue = (operation: 'create' | 'update', recordId: string) =>
  queueOperation({ collection: 'items', operation, recordId, workspaceId: 'w', hlc: { ts: 1, counter: 0, node: 'n' } });

afterEach(() => offlineDb.syncQueue.clear());

describe('folderReady', () => {
  it('is true at once for the root, for a folder nothing is queued for, and for one that was only renamed', async () => {
    await queue('create', 'other');
    await queue('update', 'renamed');
    expect(await folderReady('')).toBe(true);
    expect(await folderReady('known', 0)).toBe(true);
    expect(await folderReady('renamed', 0)).toBe(true);
  });

  it('waits until the folder has left the queue', async () => {
    const op = await queue('create', 'fresh');
    let ready: boolean | undefined;
    const waiting = folderReady('fresh').then((value) => (ready = value));
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(ready).toBeUndefined();
    await dequeueOperation(op);
    await waiting;
    expect(ready).toBe(true);
  });

  it('gives up when the folder does not leave', async () => {
    await queue('create', 'stuck');
    expect(await folderReady('stuck', 0)).toBe(false);
  });
});
