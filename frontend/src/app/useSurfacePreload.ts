/**
 * @file useSurfacePreload.ts
 * @description Fetches the lazy surfaces Drive people open all day (the versions page, the comparison, the Activity page) while the browser is idle, and renders each once so the first click meets a resolved component. Same idea as the share dialog's warm-up.
 * Used by: AppShell.
 */
import { useEffect } from 'react';
import { preloadActivityView } from '@/features/drive/activity/activityChunk';
import { preloadVersionsPage } from './shell/panels/versionsPageChunk';
import { preloadVersionCompare } from '@/features/drive/versions/compareChunk';

/** Starts every download once; later calls do nothing. */
export function preloadSurfaces(): void {
  preloadActivityView();
  preloadVersionCompare();
  preloadVersionsPage();
}

export function useSurfacePreload(): void {
  useEffect(() => {
    const idle = window.requestIdleCallback ? window.requestIdleCallback(preloadSurfaces, { timeout: 4000 }) : window.setTimeout(preloadSurfaces, 3000);
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, []);
}
