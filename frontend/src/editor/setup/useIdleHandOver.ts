/**
 * @file useIdleHandOver.ts
 * @description When a page editor hands its content to the document hook's save: rapid changes (every keystroke) are coalesced into
 * one hand-over at an idle moment (at most 40 ms away), so the whole document is not serialized for each key; leaving the page (a
 * route change, closing the tab or the window, the tab going to the background, loading another address) hands it over at once, in
 * the capture phase, ahead of the document hook's own `pagehide` / `visibilitychange` handlers, which write it to the draft
 * (synchronously, in localStorage) and to the device's store.
 * Used by: page-editor's page save.
 */
import { useCallback, useEffect, useRef } from 'react';

/** `handOver` reads the editor and hands the content over. Returns `schedule` (once for any number of changes before the idle moment) and `now`. */
export function useIdleHandOver(handOver: () => void): { schedule: () => void; now: () => void } {
  const idleRef = useRef<number | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handOverRef = useRef(handOver);
  useEffect(() => {
    handOverRef.current = handOver;
  });

  const now = useCallback(() => {
    if (idleRef.current !== null && 'cancelIdleCallback' in window) window.cancelIdleCallback(idleRef.current);
    idleRef.current = null;
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    handOverRef.current();
  }, []);

  const schedule = useCallback(() => {
    if (idleRef.current !== null || timeoutRef.current) return;
    if ('requestIdleCallback' in window) idleRef.current = window.requestIdleCallback(now, { timeout: 40 });
    else timeoutRef.current = setTimeout(now, 0);
  }, [now]);

  // Leaving the page (route change, unmount) hands the last edit over, and the document hook saves it on its way out.
  useEffect(() => now, [now]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') now();
    };
    window.addEventListener('pagehide', now, true);
    window.addEventListener('beforeunload', now, true);
    document.addEventListener('visibilitychange', onHide, true);
    return () => {
      window.removeEventListener('pagehide', now, true);
      window.removeEventListener('beforeunload', now, true);
      document.removeEventListener('visibilitychange', onHide, true);
    };
  }, [now]);

  return { schedule, now };
}
