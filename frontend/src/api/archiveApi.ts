/**
 * @file archiveApi.ts
 * @description Compress and extract: starts the server jobs and follows each with a progress toast ("Compressing 3 items: 1 of 3"), then reports the result.
 * Based on docs/api/archive-edit.md
 *
 * The new archive or folder arrives through the folder's realtime event; nothing here touches the item stores.
 * Used by: the item commands (Compress to zip, Extract here).
 */
import { toastError, toastSuccess, useToastStore } from '@frameer/components';
import { pb } from './client';
import { fetchJob } from './jobsApi';

const POLL_MS = 500;
const MAX_POLL_FAILURES = 10;

type Kind = 'compress' | 'extract';

const WORDS: Record<Kind, { doing: string; failed: string }> = {
  compress: { doing: 'Compressing', failed: 'The archive could not be made' },
  extract: { doing: 'Extracting', failed: 'The archive could not be extracted' },
};

/** Follows a job with one toast that shows progress and turns into a success or an error. Resolves when the job ended. */
export async function trackArchiveJob(kind: Kind, jobId: string, total: number, success: (name: string) => string, pollMs: number = POLL_MS): Promise<void> {
  const words = WORDS[kind];
  const text = (done: number, of: number) => (of > 0 ? `${words.doing}: ${done} of ${of}` : words.doing);
  const toastId = useToastStore.getState().addToast({ type: 'info', message: text(0, total), duration: 0, dismissible: false });
  const setMessage = (message: string) => useToastStore.setState((state) => ({ toasts: state.toasts.map((t) => (t.id === toastId ? { ...t, message } : t)) }));
  const finish = () => useToastStore.getState().removeToast(toastId);

  let failures = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    try {
      const job = await fetchJob(jobId);
      failures = 0;
      if (job.state === 'done') {
        finish();
        toastSuccess(success(job.result?.name ?? ''));
        return;
      }
      if (job.state === 'failed') {
        finish();
        toastError(job.error || words.failed);
        return;
      }
      setMessage(text(job.done, job.total || total));
    } catch {
      if (++failures >= MAX_POLL_FAILURES) {
        finish();
        toastError(`Lost track of the job. It keeps running; refresh in a moment.`);
        return;
      }
    }
  }
}

/** Compresses the items into `Archive.zip` next to the first one. Resolves when the job ended. */
export async function compressItems(ids: readonly string[]): Promise<void> {
  const { job } = await pb.send<{ job: string }>('/api/archive/compress', { method: 'POST', body: { ids } });
  await trackArchiveJob('compress', job, ids.length, (name) => `Created ${name || 'Archive.zip'}`);
}

/** Unpacks a zip into a new folder next to it. Resolves when the job ended; a refused archive throws with the server's reason. */
export async function extractItem(id: string): Promise<void> {
  const { job, total } = await pb.send<{ job: string; total: number }>(`/api/items/${encodeURIComponent(id)}/extract`, { method: 'POST' });
  await trackArchiveJob('extract', job, total, (name) => `Extracted to ${name || 'a new folder'}`);
}
