/**
 * @file QuickLookHost.tsx
 * @description Mounts Quick Look once for the whole app, and loads its code only when it is opened. The code (and the photo viewer, the commonest first picture) is also fetched while the app is idle, so the first open does not wait for a chunk: a Suspense reveal that waits for a download is held back by React for up to 300 ms, which is what made the first open slow.
 * Used by: the app shell.
 */
import { Suspense, useEffect } from 'react';
import { useRouter } from '@tanstack/react-router';
import { preloadable } from '@/items/preview/preloadable';
import { viewerFor } from '@/items/preview/registry';
import { watchForPdf } from './pdfPreload';
import { useQuickLookStore } from '@/stores/quickLookStore';

const QuickLook = preloadable(() => import('./QuickLook').then((m) => m.QuickLook));

/** Fetches Quick Look's chunks ahead of the first open. Safe to call often. */
function preloadQuickLook(): void {
  void QuickLook.preload();
  void viewerFor({ name: 'photo.jpg', mime: 'image/jpeg' })?.Viewer.preload();
}

export function QuickLookHost() {
  const open = useQuickLookStore((s) => s.open);
  const router = useRouter();
  useEffect(() => {
    const preload = () => {
      preloadQuickLook();
      // The `/i/$id` route's own chunk too: a file opens through it, and a Suspense reveal that had to wait for a download is held back by React.
      void router.preloadRoute({ to: '/i/$id', params: { id: 'preload' } }).catch(() => undefined);
    };
    // After the first paint and the listing's own requests.
    const idle = window.requestIdleCallback ? window.requestIdleCallback(preload, { timeout: 3000 }) : window.setTimeout(preload, 1500);
    // pdf.js (the first PDF drew after 440 ms without it) is fetched when a PDF is hovered or in reach, not for every session.
    const stopWatching = watchForPdf();
    return () => {
      stopWatching();
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, [router]);
  return open ? (
    <Suspense fallback={null}>
      <QuickLook />
    </Suspense>
  ) : null;
}
