/**
 * @file notificationsApi.ts
 * @description The inbox (docs/api/notifications.md): one person's notifications in a workspace with the unread count, marking them read or unread, and the realtime nudge on `notifications/<userId>`.
 * Used by: the notifications store.
 */
import { pb } from './client';

export type NotificationKind = 'mention' | 'comment' | 'cell';

export interface DriftNotification {
  id: string;
  workspace: string;
  kind: NotificationKind;
  actor: string;
  base?: string;
  row?: string;
  comment?: string;
  item?: string;
  /** "Base › Record" as it was when it was sent. */
  title: string;
  excerpt: string;
  /** '' while unread. */
  read: string;
  created: string;
}

export async function fetchNotifications(workspace: string, before = ''): Promise<{ notifications: DriftNotification[]; unread: number; next: string }> {
  return pb.send<{ notifications: DriftNotification[]; unread: number; next: string }>('/api/me/notifications', { method: 'GET', query: { workspace, ...(before ? { before } : {}) } });
}

/** Marks notifications read (or unread again); `all` reads every one of the workspace. Answers the new unread count. */
export async function markNotifications(workspace: string, change: { ids?: string[]; all?: boolean; unread?: boolean }): Promise<number> {
  const res = await pb.send<{ unread: number }>('/api/me/notifications/read', { method: 'POST', body: { workspace, ...change } });
  return res.unread;
}

export function subscribeToNotifications(user: string, callback: () => void): () => void {
  const unsubscribe = pb.realtime.subscribe(`notifications/${user}`, () => callback());
  return () => {
    void unsubscribe.then((fn) => fn()).catch(() => undefined);
  };
}
