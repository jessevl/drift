/**
 * @file notificationsStore.ts
 * @description The signed-in person's inbox in the open workspace: the notifications (newest first), the unread count for the rail's badge, marking read, and the realtime topic that reloads them when something new arrives.
 * Used by: the inbox button and its list in the shell.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchNotifications, markNotifications, subscribeToNotifications, type DriftNotification } from '@/api/notificationsApi';

interface NotificationsState {
  workspace: string | null;
  list: DriftNotification[];
  unread: number;
  loading: boolean;
  /** Loads the inbox of the workspace (again). */
  load: (workspace: string) => Promise<void>;
  markRead: (ids: string[]) => Promise<void>;
  markAllRead: () => Promise<void>;
  /** Listens for new notifications of the user in the workspace; returns the unsubscribe. */
  follow: (workspace: string, user: string) => () => void;
}

export const useNotificationsStore = create<NotificationsState>()(
  devtools(
    (set, get) => ({
      workspace: null,
      list: [],
      unread: 0,
      loading: false,
      load: async (workspace) => {
        if (get().workspace !== workspace) set({ workspace, list: [], unread: 0 }, false, 'load/switch');
        set({ loading: true }, false, 'load/start');
        try {
          const res = await fetchNotifications(workspace);
          if (get().workspace === workspace) set({ list: res.notifications, unread: res.unread, loading: false }, false, 'load');
        } catch {
          // Offline: the inbox keeps what it showed.
          set({ loading: false }, false, 'load/failed');
        }
      },
      markRead: async (ids) => {
        const { workspace, list } = get();
        if (!workspace || ids.length === 0) return;
        const now = new Date().toISOString();
        set({ list: list.map((n) => (ids.includes(n.id) && n.read === '' ? { ...n, read: now } : n)), unread: Math.max(0, get().unread - list.filter((n) => ids.includes(n.id) && n.read === '').length) }, false, 'markRead');
        try {
          const unread = await markNotifications(workspace, { ids });
          if (get().workspace === workspace) set({ unread }, false, 'markRead/done');
        } catch {
          void get().load(workspace);
        }
      },
      markAllRead: async () => {
        const { workspace, list } = get();
        if (!workspace) return;
        const now = new Date().toISOString();
        set({ list: list.map((n) => (n.read === '' ? { ...n, read: now } : n)), unread: 0 }, false, 'markAllRead');
        try {
          await markNotifications(workspace, { all: true });
        } catch {
          void get().load(workspace);
        }
      },
      follow: (workspace, user) => {
        void get().load(workspace);
        return subscribeToNotifications(user, () => void get().load(workspace));
      },
    }),
    { name: 'NotificationsStore' },
  ),
);
