/**
 * @file archiveApi.test.ts
 * @description Tests the compress and extract progress toast: progress while the job runs, then a success naming the result, or the server's error.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '@frameer/components';
import type { JobStatus } from './jobsApi';

vi.mock('./jobsApi', () => ({ fetchJob: vi.fn() }));

const { trackArchiveJob } = await import('./archiveApi');
const { fetchJob } = await import('./jobsApi');

const job = (over: Partial<JobStatus>): JobStatus => ({ id: 'j', type: 'compress', state: 'running', error: '', done: 0, total: 3, ...over });
const toasts = () => useToastStore.getState().toasts;

beforeEach(() => {
  vi.clearAllMocks();
  useToastStore.getState().clearAll();
});

describe('trackArchiveJob', () => {
  it('shows progress, then a success naming the archive', async () => {
    let finish: (status: JobStatus) => void = () => undefined;
    vi.mocked(fetchJob)
      .mockResolvedValueOnce(job({ done: 1 }))
      .mockReturnValueOnce(new Promise<JobStatus>((resolve) => (finish = resolve)));
    const pending = trackArchiveJob('compress', 'j', 3, (name) => `Created ${name}`, 1);
    expect(toasts()[0]?.message).toBe('Compressing: 0 of 3');
    await vi.waitFor(() => expect(toasts()[0]?.message).toBe('Compressing: 1 of 3'));
    finish(job({ state: 'done', done: 3, result: { items: ['a'], name: 'Archive.zip' } }));
    await pending;
    expect(toasts().map((t) => t.message)).toEqual(['Created Archive.zip']);
  });

  it('shows the reason a job failed', async () => {
    vi.mocked(fetchJob).mockResolvedValue(job({ type: 'extract', state: 'failed', error: 'This archive holds more than 10,000 entries' }));
    await trackArchiveJob('extract', 'j', 0, () => '', 1);
    expect(toasts().map((t) => [t.type, t.message])).toEqual([['error', 'This archive holds more than 10,000 entries']]);
  });
});
