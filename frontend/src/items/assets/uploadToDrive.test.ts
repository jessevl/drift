/**
 * @file uploadToDrive.test.ts
 * @description Tests for waiting on an upload task until it has become a drive item.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useUploadStore, type UploadTask } from '@/stores/uploadStore';
import { itemOfTask } from './uploadToDrive';

const task = (patch: Partial<UploadTask>): UploadTask => ({
  id: 't1', workspace: 'w', name: 'a.pdf', rootParent: '', dir: '', parent: '', size: 1, mime: 'application/pdf', mode: 'batch', conflict: 'ask', status: 'uploading', sent: 0, ...patch,
});

describe('itemOfTask', () => {
  beforeEach(() => useUploadStore.getState().reset());

  it('resolves with the item once the task is done', async () => {
    useUploadStore.getState().add([task({})]);
    const result = itemOfTask('t1');
    useUploadStore.getState().patch({ t1: { status: 'done', itemId: 'file1' } });
    await expect(result).resolves.toBe('file1');
  });

  it('resolves at once for a task that is already done, and takes the existing file when skipped', async () => {
    useUploadStore.getState().add([task({ status: 'skipped', itemId: 'old' })]);
    await expect(itemOfTask('t1')).resolves.toBe('old');
  });

  it('rejects when the task fails', async () => {
    useUploadStore.getState().add([task({})]);
    const result = itemOfTask('t1');
    useUploadStore.getState().patch({ t1: { status: 'failed', error: 'Too big' } });
    await expect(result).rejects.toThrow('Too big');
  });
});
