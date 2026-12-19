/**
 * @file AccountMenu.test.tsx
 * @description Drift's account button: the workspace tile with the person's badge, the menu with the workspaces (switching, New workspace), the theme and Sign out, and the extra rows when Yard manages Drift.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import { setupUser } from '@/test-utils/user';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ create: vi.fn(), getFullList: vi.fn(), navigate: vi.fn() }));
vi.mock('@/api', () => ({
  pb: { collection: (name: string) => (name === 'workspaces' ? { create: fake.create } : { getFullList: fake.getFullList }) },
  getCurrentUserId: () => 'u1',
  safeFilter: (template: string) => template,
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => fake.navigate }));
vi.mock('./signOut', () => ({ signOut: vi.fn() }));
vi.mock('@/api/suiteApi', async (original) => ({
  ...(await original<typeof import('@/api/suiteApi')>()),
  fetchSuiteInfo: vi.fn(() => Promise.resolve({ managed: false, yardUrl: '', clientId: 'drift', public: false })),
}));

import { useAuthStore, type User } from '@/stores/authStore';
import { useSuiteStore } from '@/stores/suiteStore';
import { useWorkspaceStore, type WorkspaceWithRole } from '@/stores/workspaceStore';
import { signOut } from './signOut';
import { AccountButton } from './AccountMenu';

const workspace = (id: string, name: string, role: WorkspaceWithRole['role']): WorkspaceWithRole => ({
  id, name, owner: 'u1', isPersonal: false, storageUsed: 0, rootCount: 0, role,
});
const jelle: User = { id: 'u1', email: 'jelle@example.com', name: 'Jelle Vos', avatar: '', verified: true, timezone: '', theme: 'system', defaultWorkspace: 'w1' };

beforeEach(() => {
  vi.clearAllMocks();
  const list = [workspace('w1', 'Personal', 'owner'), workspace('w2', 'Team', 'member')];
  useWorkspaceStore.setState({ workspaces: list, currentWorkspaceId: 'w1', currentWorkspace: list[0] ?? null });
  useAuthStore.setState({ user: jelle });
  useSuiteStore.setState({ info: { managed: false, yardUrl: '', clientId: 'drift', public: false } });
});

const open = async (user: ReturnType<typeof setupUser>) => user.click(screen.getByRole('button', { name: /^Account \(Jelle Vos\)/ }));

describe('AccountButton', () => {
  it('shows the open workspace tile with the person as a badge', () => {
    render(<AccountButton />);
    const button = screen.getByRole('button', { name: 'Account (Jelle Vos)' });
    expect(button).toHaveTextContent('P');
    expect(within(button).getByTestId('account-badge')).toHaveTextContent('JV');
  });

  it('lays the tile\'s soft coral on the paper, so its coral-ink letter keeps 4.5:1 (tokens.test.ts checks the pair)', () => {
    render(<AccountButton />);
    const tile = screen.getByTestId('workspace-tile');
    expect(tile.className).toContain('[background:linear-gradient(var(--coral-soft),var(--coral-soft)),var(--paper)]');
    expect(tile.className).toContain('text-[var(--coral-ink)]');
    expect(tile.className).not.toContain('bg-[var(--coral-soft)]');
  });

  it('lists the workspaces with roles, marks the open one, and has no Yard rows when standalone', async () => {
    const user = setupUser();
    render(<AccountButton />);
    await open(user);
    const options = within(screen.getByRole('list', { name: 'Workspaces' })).getAllByRole('button');
    expect(options.map((o) => o.textContent)).toEqual(['PPersonalOwner', 'TTeam']);
    expect(options[0]).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText('jelle@example.com')).toBeInTheDocument();
    expect(screen.queryByText(/Signed in with Yard/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Yard account/ })).not.toBeInTheDocument();
  });

  it('switches workspace and closes', async () => {
    const user = setupUser();
    render(<AccountButton />);
    await open(user);
    await user.click(screen.getByRole('button', { name: /team/i }));
    expect(useWorkspaceStore.getState().currentWorkspaceId).toBe('w2');
    expect(screen.queryByRole('dialog', { name: 'Account' })).not.toBeInTheDocument();
  });

  it('closes with Escape', async () => {
    const user = setupUser();
    render(<AccountButton />);
    await open(user);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Account' })).not.toBeInTheDocument();
  });

  it('signs out and opens Settings, Account', async () => {
    const user = setupUser();
    render(<AccountButton />);
    await open(user);
    await user.click(screen.getByRole('button', { name: 'Your account' }));
    expect(fake.navigate).toHaveBeenCalledWith({ to: '/settings/$section', params: { section: 'account' } });
    await open(user);
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalledOnce();
  });

  it('creates a workspace and opens it', async () => {
    fake.create.mockResolvedValue({ id: 'w3', name: 'Side project', owner: 'u1', isPersonal: false, storageUsed: 0, rootCount: 0 });
    fake.getFullList.mockResolvedValue([
      { id: 'm1', role: 'owner', expand: { workspace: { id: 'w1', name: 'Personal', owner: 'u1' } } },
      { id: 'm3', role: 'owner', expand: { workspace: { id: 'w3', name: 'Side project', owner: 'u1' } } },
    ]);
    const user = setupUser();
    render(<AccountButton />);
    await open(user);
    await user.click(screen.getByRole('button', { name: /new workspace/i }));
    await user.type(await screen.findByLabelText(/^name$/i), 'Side project');
    await user.click(screen.getByRole('button', { name: /^create$/i }));
    await waitFor(() => expect(useWorkspaceStore.getState().currentWorkspaceId).toBe('w3'));
    expect(fake.create).toHaveBeenCalledWith({ name: 'Side project' });
  });

  it('shows who signed in and the Yard account link under Yard', async () => {
    useSuiteStore.setState({ info: { managed: true, yardUrl: 'https://box.local', clientId: 'drift', public: false } });
    const user = setupUser();
    render(<AccountButton />);
    await open(user);
    expect(screen.getByText('Signed in with Yard')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Yard account/ })).toHaveAttribute('href', 'https://box.local/account');
  });
});
