/**
 * @file copyJobs.test.ts
 * @description Tests the copy progress toast: it shows progress while the job runs and turns into a success, an error, or a "lost track" message.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '@frameer/components';
import type { JobStatus } from './jobsApi';

vi.mock('./jobsApi', () => ({ fetchJob: vi.fn() }));

const { trackCopyJob } = await import('./copyJobs');
const { fetchJob } = await import('./jobsApi');

const job = (over: Partial<JobStatus>): JobStatus => ({ id: 'j', type: 'copy', state: 'running', error: '', done: 0, total: 5000, ...over });
const toasts = () => useToastStore.getState().toasts;

beforeEach(() => {
  vi.clearAllMocks();
  useToastStore.getState().clearAll();
});

describe('trackCopyJob', () => {
  it('updates one toast with the progress, then replaces it with a success', async () => {
    let finish: (status: JobStatus) => void = () => undefined;
    vi.mocked(fetchJob)
      .mockResolvedValueOnce(job({ done: 2000 }))
      .mockReturnValueOnce(new Promise<JobStatus>((resolve) => (finish = resolve)));
    const pending = trackCopyJob('j', 5000, 1);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]?.message).toBe('Copying 5000 items: 0 of 5000');
    await vi.waitFor(() => expect(toasts()[0]?.message).toBe('Copying 5000 items: 2000 of 5000'));
    finish(job({ state: 'done', done: 5000 }));
    await pending;
    expect(toasts().map((t) => t.message)).toEqual(['Copied 5000 items']);
  });

  it('shows the error of a failed job', async () => {
    vi.mocked(fetchJob).mockResolvedValue(job({ state: 'failed', error: 'disk full' }));
    await trackCopyJob('j', 5000, 1);
    expect(toasts().map((t) => [t.type, t.message])).toEqual([['error', 'disk full']]);
  });

  it('gives up after repeated poll failures but says the copy continues', async () => {
    vi.mocked(fetchJob).mockRejectedValue(new Error('offline'));
    await trackCopyJob('j', 5000, 1);
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toMatchObject({ type: 'error' });
    expect(toasts()[0]?.message).toContain('keeps running');
  });
});
