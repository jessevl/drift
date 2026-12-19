/**
 * @file copyJobs.ts
 * @description Follows a large copy that the server runs as a job: a persistent toast shows "Copying N items: x of N" while the job is polled, then turns into a success or an error.
 * Based on docs/api/downloads.md (`GET /api/jobs/{id}`)
 *
 * The toast is updated in place through the toast store (it has no update call, so the message is patched). The copies
 * themselves arrive through the folder's realtime event; nothing here touches the item stores.
 * Used by: itemsApi (copyItems).
 */
import { toastError, toastSuccess, useToastStore } from '@frameer/components';
import { fetchJob } from './jobsApi';

const POLL_MS = 500;
/** Gives up after this many consecutive failed polls (the job itself keeps running on the server). */
const MAX_POLL_FAILURES = 10;

function message(done: number, total: number): string {
  return total > 0 ? `Copying ${total} items: ${done} of ${total}` : 'Copying items';
}

/** Starts following a copy job. Resolves with the ids of the root copies when it is done ([] when it failed or was lost). */
export async function trackCopyJob(jobId: string, total: number, pollMs: number = POLL_MS): Promise<string[]> {
  const toastId = useToastStore.getState().addToast({ type: 'info', message: message(0, total), duration: 0, dismissible: false });
  const setMessage = (text: string) =>
    useToastStore.setState((state) => ({ toasts: state.toasts.map((t) => (t.id === toastId ? { ...t, message: text } : t)) }));
  const finish = () => useToastStore.getState().removeToast(toastId);

  let failures = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    try {
      const job = await fetchJob(jobId);
      failures = 0;
      if (job.state === 'done') {
        finish();
        toastSuccess(`Copied ${job.total || total} items`);
        return job.result?.items ?? [];
      }
      if (job.state === 'failed') {
        finish();
        toastError(job.error || 'The copy failed');
        return [];
      }
      setMessage(message(job.done, job.total || total));
    } catch {
      if (++failures >= MAX_POLL_FAILURES) {
        finish();
        toastError('Lost track of the copy. It keeps running; refresh in a moment.');
        return [];
      }
    }
  }
}
