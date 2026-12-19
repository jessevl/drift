/**
 * @file useOfflineFiles.ts
 * @description Keeps this device's offline files current for the open workspace: loads the marks kept on the device, then reconciles at start, on reconnect, when the tab becomes visible and every five minutes.
 * Used by: the app shell.
 */
import { useEffect } from 'react';
import { useOfflineStore } from '@/stores/offlineStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

const RECHECK_MS = 5 * 60 * 1000;

export function useOfflineFiles(): void {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspaceId);

  useEffect(() => {
    if (!workspaceId) return;
    const store = useOfflineStore.getState();
    void store.hydrate(workspaceId).then(() => store.sync(workspaceId));
    const check = () => void useOfflineStore.getState().sync(workspaceId);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(check, RECHECK_MS);
    return () => {
      window.removeEventListener('online', check);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
      useOfflineStore.getState().reset();
    };
  }, [workspaceId]);
}
