/**
 * @file SettingsPane.test.tsx
 * @description Tests the Settings pane: the sections under You, Workspace and Connections and server as links with the open one current, the search that lists matching settings with their section and links to it, and the note when nothing matches; and the route body for a section that does not exist.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const OPEN = vi.hoisted(() => '/settings/storage');
const location = vi.hoisted(() => ({ pathname: OPEN }));
vi.mock('@tanstack/react-router', () => ({ useLocation: () => location, useRouter: () => ({ history: { push: vi.fn() } }), Navigate: () => null }));
vi.mock('@frameer/shell/useShellMode', () => ({ useIsMobile: () => false }));

const { SettingsPane } = await import('./SettingsPane');
const { SettingsSectionView } = await import('../../views/SettingsRoute');

beforeEach(() => {
  location.pathname = OPEN;
});

describe('SettingsPane', () => {
  it('lists the sections in their groups, each a link, with the open one current', () => {
    render(<SettingsPane />);
    // The heading is the frame's (PaneHeadings), in line with the docked bar.
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    const names = (group: string) => within(screen.getByRole('region', { name: group })).getAllByRole('link').map((row) => row.textContent);
    expect(names('You')).toEqual(['Profile', 'Appearance', 'Focus timer', 'Keyboard']);
    expect(names('Workspace')).toEqual(['Members', 'Storage', 'Photos', 'Documents', 'Import']);
    expect(names('Connections and server')).toEqual(['Sign-in and security', 'Phones and apps', 'Compass']);
    const storage = screen.getByRole('link', { name: /^Storage$/ });
    expect(storage).toHaveAttribute('aria-current', 'page');
    expect(storage).toHaveAttribute('href', '/settings/storage');
    expect(screen.getByRole('link', { name: 'Appearance' })).not.toHaveAttribute('aria-current');
  });

  it('finds a setting by a keyword and links to its section', () => {
    render(<SettingsPane />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search settings' }), { target: { value: 'quota' } });
    expect(screen.queryByRole('region', { name: 'You' })).toBeNull();
    const results = screen.getByRole('region', { name: 'Matching settings' });
    expect(within(results).getByRole('link', { name: /^Storage · Storage$/ })).toHaveAttribute('href', '/settings/storage');
  });

  it('says so when nothing matches, and Escape clears the search', () => {
    render(<SettingsPane />);
    const search = screen.getByRole('searchbox', { name: 'Search settings' });
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText(/No settings match/)).toBeInTheDocument();
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(screen.getByRole('region', { name: 'You' })).toBeInTheDocument();
  });
});

describe('SettingsSectionView', () => {
  it('says there is no such section for an unknown one', () => {
    render(<SettingsSectionView section="nope" />);
    expect(screen.getByRole('heading', { name: 'Not found' })).toBeInTheDocument();
    expect(screen.getByText(/no settings section called “nope”/)).toBeInTheDocument();
  });
});
