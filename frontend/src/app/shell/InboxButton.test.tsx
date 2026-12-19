/**
 * @file InboxButton.test.tsx
 * @description The inbox on the rail: the unread badge, the list in words, choosing a notification (read, then the record opens) and where each kind leads.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
vi.mock('@/items/ui/PersonAvatar', () => ({ PersonAvatar: () => null }));
const api = vi.hoisted(() => ({
  fetchNotifications: vi.fn(() => Promise.resolve({ notifications: [], unread: 0, next: '' })),
  markNotifications: vi.fn(() => Promise.resolve(0)),
  subscribeToNotifications: vi.fn(() => () => undefined),
}));
vi.mock('@/api/notificationsApi', () => api);
vi.mock('@/api/peopleApi', () => ({ fetchPeople: vi.fn(() => Promise.resolve([{ id: 'u2', name: 'Ana' }])) }));

const { InboxButton } = await import('./InboxButton');
const { notificationHref, notificationVerb } = await import('./inboxModel');
const { useNotificationsStore } = await import('@/stores/notificationsStore');

describe('InboxButton', () => {
  it('says where each notification leads and what happened', () => {
    expect(notificationHref({ base: 'b1', row: 'r1' })).toBe('/i/b1?row=r1');
    expect(notificationHref({ item: 'p1' })).toBe('/i/p1');
    expect(notificationHref({})).toBeNull();
    expect(notificationVerb('comment')).toBe('commented on');
  });

  it('shows the unread count and opens the record of a notification', () => {
    useNotificationsStore.setState({
      workspace: null,
      unread: 1,
      list: [{ id: 'n1', workspace: 'w', kind: 'mention', actor: 'u2', base: 'b1', row: 'r1', title: 'Launch › Venue', excerpt: 'see this', read: '', created: '2026-11-13 10:00:00.000Z' }],
    });
    render(<InboxButton />);
    expect(screen.getByTestId('inbox-unread')).toHaveTextContent('1');
    fireEvent.click(screen.getByRole('button', { name: 'Inbox, 1 unread' }));
    const entry = screen.getByTestId('notification');
    expect(entry).toHaveTextContent('mentioned you in a comment on Launch › Venue');
    fireEvent.click(entry);
    expect(push).toHaveBeenCalledWith('/i/b1?row=r1');
  });
});
