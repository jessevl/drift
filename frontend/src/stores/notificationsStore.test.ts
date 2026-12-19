/**
 * @file notificationsStore.test.ts
 * @description The inbox store: loading a workspace's notifications and unread count, marking one read and all read (optimistic, then the server's count), and reloading when the realtime topic fires.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriftNotification } from '@/api/notificationsApi';

const api = vi.hoisted(() => ({
  fetchNotifications: vi.fn(),
  markNotifications: vi.fn(),
  subscribeToNotifications: vi.fn(),
}));
vi.mock('@/api/notificationsApi', () => api);

const { useNotificationsStore } = await import('./notificationsStore');

const note = (id: string, read = ''): DriftNotification => ({ id, workspace: 'w', kind: 'mention', actor: 'u2', base: 'b', row: 'r', title: 'Launch › Venue', excerpt: 'hi', read, created: '2026-11-13 10:00:00.000Z' });

describe('notificationsStore', () => {
  beforeEach(() => {
    useNotificationsStore.setState({ workspace: null, list: [], unread: 0, loading: false });
    api.fetchNotifications.mockResolvedValue({ notifications: [note('a'), note('b'), note('c', 'x')], unread: 2, next: '' });
    api.markNotifications.mockResolvedValue(1);
  });

  it('loads the inbox and marks one read', async () => {
    await useNotificationsStore.getState().load('w');
    expect(useNotificationsStore.getState().unread).toBe(2);
    await useNotificationsStore.getState().markRead(['a']);
    expect(api.markNotifications).toHaveBeenCalledWith('w', { ids: ['a'] });
    expect(useNotificationsStore.getState().list.find((n) => n.id === 'a')?.read).not.toBe('');
    expect(useNotificationsStore.getState().unread).toBe(1);
  });

  it('marks all read at once', async () => {
    await useNotificationsStore.getState().load('w');
    await useNotificationsStore.getState().markAllRead();
    expect(api.markNotifications).toHaveBeenCalledWith('w', { all: true });
    expect(useNotificationsStore.getState().unread).toBe(0);
    expect(useNotificationsStore.getState().list.every((n) => n.read !== '')).toBe(true);
  });

  it('reloads when something new arrives', async () => {
    let nudge = () => undefined as void;
    api.subscribeToNotifications.mockImplementation((_user: string, callback: () => void) => {
      nudge = callback;
      return () => undefined;
    });
    useNotificationsStore.getState().follow('w', 'me');
    expect(api.subscribeToNotifications).toHaveBeenCalledWith('me', expect.any(Function));
    nudge();
    await vi.waitFor(() => expect(api.fetchNotifications).toHaveBeenCalledTimes(2));
  });
});
