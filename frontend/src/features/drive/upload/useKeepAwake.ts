/**
 * @file useKeepAwake.ts
 * @description Keeps the screen on while files are being sent: a phone that locks its screen stops the page, and with it the upload.
 * Used by: the upload host.
 */
import { useEffect } from 'react';
import { useUploadStore } from '@/stores/uploadStore';

export function useKeepAwake(): void {
  const sending = useUploadStore((s) => !s.paused && !s.hold && Object.values(s.tasks).some((task) => task.status === 'uploading' || task.status === 'queued'));

  useEffect(() => {
    if (!sending || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let over = false;
    // The browser drops the lock whenever the page is hidden, so it is asked for again when the page is back.
    const hold = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock
        .request('screen')
        .then((granted) => {
          if (over) void granted.release();
          else lock = granted;
        })
        .catch(() => undefined); // low battery: the upload goes on while the screen does
    };
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', hold);
      void lock?.release();
    };
  }, [sending]);
}
