/**
 * @file uploadQueueFiles.test.ts
 * @description Tests the drive-file side of the upload queue: files wait in IndexedDB with their destination, survive a reload, and never reach the inline-asset worker.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn();

vi.mock('@/api/client', () => ({
  pb: { baseURL: 'https://drift.test', send: (...args: unknown[]) => send(...args) },
}));
vi.mock('@/stores/workspaceStore', () => ({
  useWorkspaceStore: { getState: () => ({ currentWorkspaceId: 'w1' }) },
}));

const queue = await import('./uploadQueue');
const { offlineDb } = await import('./offlineDb');

const entry = (id: string, name: string) => ({
  id: `file:${id}`,
  workspace: 'w1',
  mime: 'text/plain',
  name,
  size: 3,
  file: new File(['abc'], name),
  parent: 'folder1',
  dir: 'Trip',
  conflict: 'ask' as const,
});

beforeEach(async () => {
  send.mockReset();
  await offlineDb.uploadQueue.clear();
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
});

describe('drive files in the upload queue', () => {
  it('keeps the same bytes under two names, with the destination and the file itself', async () => {
    await queue.queueDriveFile(entry('1', 'a.txt'));
    await queue.queueDriveFile(entry('2', 'b.txt'));

    const rows = await queue.listQueuedDriveFiles();
    expect(rows.map((r) => r.name)).toEqual(['a.txt', 'b.txt']);
    expect(rows[0]).toMatchObject({ kind: 'file', parent: 'folder1', dir: 'Trip', conflict: 'ask', sha: '' });
    expect(rows[0]?.file).toBeDefined(); // a real browser stores the File itself, with its name and modification time
  });

  it('removes files that finished', async () => {
    await queue.queueDriveFile(entry('1', 'a.txt'));
    await queue.queueDriveFile(entry('2', 'b.txt'));
    await queue.removeQueuedDriveFiles(['file:1']);
    expect((await queue.listQueuedDriveFiles()).map((r) => r.name)).toEqual(['b.txt']);
    await queue.removeQueuedDriveFiles([]);
    expect(await queue.listQueuedDriveFiles()).toHaveLength(1);
  });

  it('are not sent by the asset worker, which only knows inline assets', async () => {
    await queue.queueDriveFile(entry('1', 'a.txt'));
    await queue.addAsset(new File(['abc'], 'inline.txt', { type: 'text/plain' }));
    send.mockResolvedValue({});
    await queue.processUploadQueue('w1');

    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]?.[0]).toBe('/api/blobs');
    expect(await queue.listQueuedDriveFiles()).toHaveLength(1);
  });

  it('count as pending uploads', async () => {
    await queue.queueDriveFile(entry('1', 'a.txt'));
    expect(await queue.getPendingUploadCount('w1')).toBe(1);
  });
});

describe('files of several tabs', () => {
  it('go to the tab that takes them over, unless their own tab is open', async () => {
    await queue.noteDriveFiles([
      { ...entry('1', 'a.txt'), owner: 'gone', createdAt: 1 },
      { ...entry('2', 'b.txt'), owner: 'open', createdAt: 2 },
      { ...entry('3', 'c.txt'), createdAt: 3 },
    ]);
    const mine = await queue.claimDriveFiles('me', new Set(['open']));
    expect(mine.rows.map((r) => r.name)).toEqual(['a.txt', 'c.txt']);
    expect(mine.others).toBe(1);

    // A second tab that starts now finds nothing left to take.
    const second = await queue.claimDriveFiles('second', new Set(['open', 'me']));
    expect(second).toEqual({ rows: [], others: 3 });
  });

  it('keep the answer to a name conflict', async () => {
    await queue.queueDriveFile(entry('1', 'a.txt'));
    await queue.amendDriveFiles(['file:1', 'file:gone'], { conflict: 'replace' });
    expect((await queue.listQueuedDriveFiles())[0]).toMatchObject({ name: 'a.txt', conflict: 'replace' });
  });
});
