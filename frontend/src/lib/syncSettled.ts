/**
 * @file syncSettled.ts
 * @description Resolves once the sync queue has sent what was written before the call (nothing pending), or after a few seconds anyway. Views that read the server's counts or listings after a local write wait on it, so they do not read before the write arrived.
 * Used by: photosContextStore.
 */
import { useSyncStore } from '@/stores/syncStore';

/** Long enough for a slow link; an offline device never settles, and the view keeps what it has. */
const MAX_WAIT_MS = 6000;

export async function syncSettled(maxWait = MAX_WAIT_MS): Promise<void> {
  // The write that just happened may not be counted yet: look once, then listen.
  await useSyncStore.getState().updatePendingCount();
  if (useSyncStore.getState().pendingCount === 0) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const unsubscribe = useSyncStore.subscribe((state) => {
      if (state.pendingCount === 0) done();
    });
    const timer = setTimeout(done, maxWait);
  });
}
