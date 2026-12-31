/**
 * @file PhoneTools.test.tsx
 * @description The phone's way to the inbox: a dot on More and the unread count beside More's Inbox entry, which opens the notifications; choosing one opens its record. The tree button (in the pill, or in More), and Focus moving into More where the tree takes its place.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { resetSuiteApps } from '@frameer/shell/suiteApps';

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }), useNavigate: () => vi.fn() }));
vi.mock('@/items/ui/PersonAvatar', () => ({ PersonAvatar: () => null }));
vi.mock('@/api/notificationsApi', () => ({
  fetchNotifications: vi.fn(() => Promise.resolve({ notifications: [], unread: 0, next: '' })),
  markNotifications: vi.fn(() => Promise.resolve(0)),
  subscribeToNotifications: vi.fn(() => () => undefined),
}));
const suiteJson = vi.hoisted(() => ({ apps: [] as unknown[] }));
vi.mock('@/api/suiteApi', async (original) => ({
  ...(await original<typeof import('@/api/suiteApi')>()),
  fetchSuiteApps: vi.fn(() => Promise.resolve(suiteJson.apps)),
  fetchSuiteInfo: vi.fn(() => Promise.resolve({ managed: false, yardUrl: '', clientId: 'drift', public: false })),
}));
vi.mock('@/api/peopleApi', () => ({ fetchPeople: vi.fn(() => Promise.resolve([])) }));

const { PhoneTools } = await import('./PhoneTools');
const { useNotificationsStore } = await import('@/stores/notificationsStore');

describe('PhoneTools', () => {
  it('leads to the inbox from More', () => {
    useNotificationsStore.setState({
      workspace: null,
      unread: 2,
      list: [{ id: 'n1', workspace: 'w', kind: 'mention', actor: 'u2', base: 'b1', row: 'r1', title: 'Launch › Venue', excerpt: '', read: '', created: '2026-11-13 10:00:00.000Z' }],
    });
    render(<PhoneTools />);
    fireEvent.click(screen.getByRole('button', { name: 'More, 2 unread in the inbox' }));
    const entry = screen.getByRole('menuitem', { name: /Inbox/ });
    expect(entry).toHaveTextContent('2');
    fireEvent.click(entry);
    fireEvent.click(screen.getByTestId('notification'));
    expect(push).toHaveBeenCalledWith('/i/b1?row=r1');
  });

  it('opens the account menu as a sheet from More, with Sign out in it', () => {
    render(<PhoneTools />);
    fireEvent.click(screen.getByRole('button', { name: /^More/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Account' }));
    expect(screen.getByRole('dialog', { name: 'Account' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('draws Focus as a flat tool only where it applies, beside Search and More', () => {
    const { rerender } = render(<PhoneTools />);
    expect(screen.queryByRole('button', { name: 'Start focus' })).toBeNull();
    rerender(<PhoneTools showFocus />);
    expect(screen.getByRole('button', { name: 'Start focus' })).toHaveClass('fr-pt');
    expect(screen.getByRole('button', { name: 'Search' })).toBeInTheDocument();
    expect(screen.queryByTestId('sync-boat')).toBeNull();
  });

  it('ends More with the other suite apps, and draws nothing without one', async () => {
    suiteJson.apps = [{ id: 'reel', url: 'https://reel.example' }];
    resetSuiteApps();
    const { unmount } = render(<PhoneTools />);
    fireEvent.click(screen.getByRole('button', { name: /^More/ }));
    expect(await screen.findByTestId('suite-apps-reel')).toHaveAttribute('href', 'https://reel.example');
    unmount();
    suiteJson.apps = [];
    resetSuiteApps();
    render(<PhoneTools />);
    fireEvent.click(screen.getByRole('button', { name: /^More/ }));
    await screen.findByRole('menuitem', { name: 'Settings' });
    expect(screen.queryByTestId('suite-apps-list')).toBeNull();
  });

  it('puts the tree at the top of More where the page asks for it, and leaves Search and More in the pill', () => {
    useNotificationsStore.setState({ unread: 0, list: [] });
    const browse = vi.fn();
    render(<PhoneTools onBrowse={browse} browseLabel="Browse drive" browseInMore />);
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Search', 'More']);
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    const [first] = screen.getAllByRole('menuitem');
    expect(first).toHaveTextContent('Browse drive');
    fireEvent.click(first as HTMLElement);
    expect(browse).toHaveBeenCalled();
  });

  it('puts the tree first in the pill and moves Focus into More, its ring back in Search\'s place while a session runs', async () => {
    const { usePomodoroStore } = await import('@/stores/pomodoroStore');
    useNotificationsStore.setState({ unread: 0, list: [] });
    const browse = vi.fn();
    const { unmount } = render(<PhoneTools showFocus onBrowse={browse} browseLabel="Browse tasks" />);
    const tools = screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));
    expect(tools).toEqual(['Browse tasks', 'Search', 'More']);
    fireEvent.click(screen.getByRole('button', { name: 'Browse tasks' }));
    expect(browse).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^More/ }));
    expect(screen.getByRole('menuitem', { name: 'Focus' })).toBeInTheDocument();
    unmount();
    usePomodoroStore.setState({ status: 'running', timeRemaining: 600 });
    render(<PhoneTools showFocus onBrowse={browse} browseLabel="Browse tasks" />);
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Browse tasks', 'Open the focus timer, 10:00 left', 'More']);
    fireEvent.click(screen.getByRole('button', { name: /^More/ }));
    expect(screen.getByRole('menuitem', { name: 'Search' })).toBeInTheDocument();
    usePomodoroStore.setState({ status: 'idle' });
  });
});
