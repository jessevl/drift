/**
 * @file useInbox.ts
 * @description Following the inbox: the open workspace's notifications load and new ones arrive over realtime while a bell (the rail's) or the phone's tools are mounted; the list is refreshed as the inbox opens.
 * Used by: InboxButton, PhoneTools.
 */
import { useEffect } from 'react';
import { useAuthStore } from '@/stores/authStore';
import { useNotificationsStore } from '@/stores/notificationsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

/** Loads the open workspace's notifications and follows new ones while mounted; returns the unread count. */
export function useInboxFollow(): number {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const me = useAuthStore((s) => s.user?.id ?? '');
  useEffect(() => {
    if (!workspace || !me) return;
    void usePeopleStore.getState().load(workspace);
    return useNotificationsStore.getState().follow(workspace, me);
  }, [workspace, me]);
  return useNotificationsStore((s) => s.unread);
}

/** Refreshes the list as the inbox opens. */
export function refreshInbox() {
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  if (workspace) void useNotificationsStore.getState().load(workspace);
}
