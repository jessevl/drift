/**
 * @file preloadShare.ts
 * @description Fetches the share dialog's lazy chunk before anyone clicks Share. The dialog is a lazy chunk (ItemOverlays imports it the same way), so a cold click waited about 300 ms for the download before anything showed; the browser's module cache makes this import the one the click would have made. It runs when the browser is idle after the first paint, or at the first pointer move, whichever comes first.
 * Used by: AppShell.
 *
 * The download is only half of it: React holds the first reveal of a lazy component back about 300 ms after it showed the
 * Suspense fallback, so a dialog that merely had its chunk fetched still opened 300 ms late the first time. The store's
 * warm-up renders it once with nothing to show, so the click meets an already resolved component (about 5 ms).
 */
import { useEffect } from 'react';
import { useShareDialogStore } from '@/stores/shareDialogStore';

let started = false;

/** Starts the download once; later calls do nothing. */
export function preloadShareDialog(): void {
  if (started) return;
  started = true;
  void import('./ShareDialog')
    .then(() => {
      const store = useShareDialogStore.getState();
      store.warm();
      window.setTimeout(store.endWarm, 500);
    })
    .catch(() => {
      // A failed download is tried again by the click itself.
      started = false;
    });
}

export function useShareDialogPreload(): void {
  useEffect(() => {
    const idle = window.requestIdleCallback ? window.requestIdleCallback(preloadShareDialog, { timeout: 2500 }) : window.setTimeout(preloadShareDialog, 1500);
    window.addEventListener('pointermove', preloadShareDialog, { once: true, passive: true });
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
      window.removeEventListener('pointermove', preloadShareDialog);
    };
  }, []);
}
