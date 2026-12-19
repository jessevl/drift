/**
 * @file linkedCopy.ts
 * @description Starts Copy into Drive of a linked file or folder and follows its job: a persistent toast shows "Copying x of y files" while the job is polled, then turns into a success (with a note when some files could not be copied) or an error.
 * Based on docs/api/linked.md ("Copy into Drive")
 *
 * The new files arrive in the Drive through the folders' realtime events; nothing here touches the item stores.
 * Used by: the linked-folder view.
 */
import { toastError, toastSuccess, useToastStore } from '@frameer/components';
import { fetchJob } from './jobsApi';
import { startLinkedCopy } from './linkedApi';

const POLL_MS = 700;
const MAX_POLL_FAILURES = 10;

const filesText = (n: number): string => `${n} ${n === 1 ? 'file' : 'files'}`;

/** Starts the copy and follows it. Returns when the job ended (tests await it). */
export async function copyLinkedIntoDrive(workspace: string, name: string, path: string, parent: string, pollMs: number = POLL_MS): Promise<void> {
  let jobId: string;
  try {
    jobId = await startLinkedCopy(workspace, name, path, parent);
  } catch (error) {
    toastError(error instanceof Error && error.message ? error.message : 'Could not start the copy');
    return;
  }
  const toastId = useToastStore.getState().addToast({ type: 'info', message: 'Copying into Drive', duration: 0, dismissible: false });
  const setMessage = (text: string) => useToastStore.setState((state) => ({ toasts: state.toasts.map((t) => (t.id === toastId ? { ...t, message: text } : t)) }));
  const finish = () => useToastStore.getState().removeToast(toastId);

  let failures = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    try {
      const job = await fetchJob(jobId);
      failures = 0;
      if (job.state === 'done') {
        finish();
        const result = job.result ?? {};
        const failed = result.failed?.length ?? 0;
        const copied = (result.copied ?? 0) + (result.skipped ?? 0);
        toastSuccess(failed > 0 ? `Copied ${filesText(copied)} into Drive. ${filesText(failed)} could not be copied.` : `Copied ${filesText(copied)} into Drive`);
        return;
      }
      if (job.state === 'failed') {
        finish();
        toastError(job.error || 'The copy failed');
        return;
      }
      setMessage(job.total > 0 ? `Copying into Drive: ${job.done} of ${filesText(job.total)}` : 'Copying into Drive');
    } catch {
      if (++failures >= MAX_POLL_FAILURES) {
        finish();
        toastError('Lost track of the copy. It keeps running on the server; refresh in a moment.');
        return;
      }
    }
  }
}
