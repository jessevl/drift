/**
 * @file useOfficePresence.ts
 * @description Keeps the presence store fresh while a listing is on screen: one snapshot when it mounts (and when the device comes back online), then the server's realtime pushes (`presence/office:<workspace>`), and a sweep that expires people the server stopped repeating. Only while the device is online.
 *
 * Used by: ChildrenView.
 */
import { useEffect } from 'react';
import { subscribeToEditing } from '@/api/officeApi';
import { useOfficePresenceStore } from '@/stores/officePresenceStore';
import { useSyncStore } from '@/stores/syncStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

/** How often the table is checked for people who went quiet. */
export const SWEEP_MS = 15_000;

export function useOfficePresence(): void {
  const online = useSyncStore((s) => s.isOnline);
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  useEffect(() => {
    if (!online || !workspace) return;
    const store = useOfficePresenceStore.getState();
    // Subscribe first, then fetch: a change between the two is applied over the snapshot rather than missed.
    const unsubscribe = subscribeToEditing(workspace, (message) => useOfficePresenceStore.getState().apply(message));
    void store.refresh(workspace);
    const timer = window.setInterval(() => useOfficePresenceStore.getState().sweep(), SWEEP_MS);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
  }, [online, workspace]);
}
