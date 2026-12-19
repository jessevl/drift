/**
 * @file AppRail.test.tsx
 * @description Tests Drift's rail: its order (Search, Drive, Photos, Pages, Tasks, Whiteboards, Bases, then the foot: the app switcher (only with other suite apps), the Settings link (marked while Settings is open), the account button last), and that the search button is a real button that opens the command palette.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSuiteApps } from '@frameer/shell/suiteApps';
import { useUIStore } from '@/stores/uiStore';

vi.mock('./AccountMenu', () => ({ AccountButton: () => <button type="button">Workspace</button> }));
vi.mock('@/features/smart/SmartRailEntries', () => ({ SmartRailEntries: () => null }));
const fetchSuiteApps = vi.fn(() => Promise.resolve({ apps: [] as unknown[] }));
vi.mock('@/api/suiteApi', () => ({ fetchSuiteApps }));
vi.mock('@frameer/shell/AppLink', () => ({ AppLink: ({ children, href, ...rest }: { children?: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));

const { AppRail } = await import('./AppRail');

const hover = { onPointerEnter: () => undefined, onPointerLeave: () => undefined };

describe('AppRail', () => {
  beforeEach(() => {
    useUIStore.setState({ paletteOpen: false });
    resetSuiteApps();
    fetchSuiteApps.mockResolvedValue({ apps: [] });
  });

  it('has a search button that opens the palette and is reachable by keyboard', () => {
    render(<AppRail activeView="drive" pathname="/drive" hover={hover} />);
    const search = screen.getByRole('button', { name: 'Search (⌘K)' });
    expect(search).toHaveAttribute('aria-haspopup', 'dialog');
    expect(search).not.toHaveAttribute('tabindex', '-1');
    fireEvent.click(search);
    expect(useUIStore.getState().paletteOpen).toBe(true);
  });

  it('puts search before the views', () => {
    render(<AppRail activeView="drive" pathname="/drive" hover={hover} />);
    const search = screen.getByRole('button', { name: 'Search (⌘K)' });
    const views = screen.getByRole('navigation', { name: 'Views' });
    expect(search.compareDocumentPosition(views) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lists the views in rail order, with labelled links and the active one marked', () => {
    render(<AppRail activeView="photos" pathname="/drive/photos" hover={hover} />);
    const links = within(screen.getByRole('navigation', { name: 'Views' })).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('aria-label'))).toEqual(['Drive', 'Photos', 'Pages', 'Tasks', 'Whiteboards', 'Bases']);
    expect(screen.getByRole('link', { name: 'Photos' })).toHaveAttribute('aria-current', 'page');
  });

  it('orders the foot as the suite does: Settings, then the account last, and no sync picture', () => {
    render(<AppRail activeView="drive" pathname="/drive" hover={hover} />);
    const settings = screen.getByRole('link', { name: 'Settings' });
    const account = screen.getByRole('button', { name: 'Workspace' });
    expect(settings).toHaveAttribute('href', '/settings');
    expect(settings).not.toHaveAttribute('aria-current');
    expect(screen.queryByTestId('sync-boat')).toBeNull();
    expect(Boolean(settings.compareDocumentPosition(account) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('shows no app switcher when Yard told Drift about no other app', async () => {
    render(<AppRail activeView="drive" pathname="/drive" hover={hover} />);
    await waitFor(() => expect(fetchSuiteApps).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Switch app' })).toBeNull();
  });

  it('shows the app switcher, before Settings, when other suite apps are installed', async () => {
    fetchSuiteApps.mockResolvedValue({ apps: [{ id: 'drift', name: 'Drift', url: 'https://drift.home' }, { id: 'harbour', name: 'Harbour', url: 'https://mail.home' }] });
    render(<AppRail activeView="drive" pathname="/drive" hover={hover} />);
    const switcher = await screen.findByRole('button', { name: 'Switch app' });
    fireEvent.click(switcher);
    expect(await screen.findByRole('menuitem', { name: /Harbour/ })).toHaveAttribute('href', 'https://mail.home');
    expect(Boolean(switcher.compareDocumentPosition(screen.getByRole('link', { name: 'Settings' })) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('marks Settings like a view while it is open, and no view with it', () => {
    render(<AppRail activeView="settings" pathname="/settings/storage" hover={hover} />);
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
    expect(within(screen.getByRole('navigation', { name: 'Views' })).queryByRole('link', { current: 'page' })).toBeNull();
  });
});
