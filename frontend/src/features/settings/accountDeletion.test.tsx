/**
 * @file accountDeletion.test.tsx
 * @description Tests the destructive settings: deleting a workspace needs its typed name, ownership goes to an admin, and account deletion asks for the password and lists the shared workspaces that block it.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ClientResponseError } from 'pocketbase';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setupUser } from '@/test-utils/user';

const fake = vi.hoisted(() => ({
  deleteWorkspace: vi.fn(),
  transferWorkspace: vi.fn(),
  deleteAccount: vi.fn(),
  signOut: vi.fn(),
  fetchWorkspaces: vi.fn(),
}));

vi.mock('@/api/accountApi', async () => {
  const actual = await vi.importActual<typeof import('@/api/accountApi')>('@/api/accountApi');
  return { ...actual, deleteWorkspace: fake.deleteWorkspace, transferWorkspace: fake.transferWorkspace, deleteAccount: fake.deleteAccount };
});
vi.mock('@frameer/hooks/useMobileDetection', () => ({ useIsTouch: () => false, useIsMobile: () => false }));
vi.mock('@/app/shell/signOut', () => ({ signOut: fake.signOut }));
vi.mock('@/api', () => ({ pb: { collection: () => ({}), authStore: { record: null } }, isAuthenticated: () => false, getCurrentUserId: () => null, onAuthChange: vi.fn(), setKeepSignedIn: vi.fn() }));

import type { Member } from '@/api/membersApi';
import { useWorkspaceStore, type WorkspaceWithRole } from '@/stores/workspaceStore';
import { DeleteAccountSection } from './DeleteAccountSection';
import { WorkspaceDangerZone } from './WorkspaceDangerZone';

const WORKSPACE: WorkspaceWithRole = { id: 'w1', name: 'Team', owner: 'u1', isPersonal: false, storageUsed: 0, rootCount: 0, role: 'owner' };
const MEMBERS: Member[] = [
  { id: 'm1', user: 'u1', role: 'owner', name: 'Ada', email: 'ada@example.com' },
  { id: 'm2', user: 'u2', role: 'admin', name: 'Grace', email: 'grace@example.com' },
  { id: 'm3', user: 'u3', role: 'member', name: 'Linus', email: 'linus@example.com' },
];

beforeEach(() => {
  vi.clearAllMocks();
  useWorkspaceStore.setState({ fetchWorkspaces: fake.fetchWorkspaces });
  fake.fetchWorkspaces.mockResolvedValue(undefined);
});

describe('WorkspaceDangerZone', () => {
  it('shows nothing to members, admins and on a personal workspace', () => {
    for (const workspace of [{ ...WORKSPACE, role: 'admin' as const }, { ...WORKSPACE, role: 'member' as const }, { ...WORKSPACE, isPersonal: true }]) {
      const { unmount } = render(<WorkspaceDangerZone workspace={workspace} members={MEMBERS} onTransferred={vi.fn()} />);
      expect(screen.queryByTestId('workspace-danger-zone')).not.toBeInTheDocument();
      unmount();
    }
  });

  it('deletes only after the workspace name is typed', async () => {
    fake.deleteWorkspace.mockResolvedValue(undefined);
    const user = setupUser();
    render(<WorkspaceDangerZone workspace={WORKSPACE} members={MEMBERS} onTransferred={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /delete this workspace/i }));
    const confirm = screen.getByRole('button', { name: /^delete workspace$/i });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/workspace name/i), 'team');
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/workspace name/i), { target: { value: 'Team' } });
    await user.click(confirm);
    await waitFor(() => expect(fake.deleteWorkspace).toHaveBeenCalledWith('w1', 'Team'));
    await waitFor(() => expect(fake.fetchWorkspaces).toHaveBeenCalled());
  });

  it('offers only admins as the new owner and asks before handing over', async () => {
    fake.transferWorkspace.mockResolvedValue(undefined);
    const onTransferred = vi.fn();
    const user = setupUser();
    render(<WorkspaceDangerZone workspace={WORKSPACE} members={MEMBERS} onTransferred={onTransferred} />);
    await user.click(screen.getByRole('button', { name: /transfer ownership/i }));
    expect(screen.getByRole('button', { name: /^transfer$/i })).toBeDisabled();
    await user.click(screen.getByRole('combobox', { name: /new owner/i }));
    expect(screen.queryByRole('option', { name: 'Linus' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'Grace' }));
    expect(screen.getByRole('region', { name: 'Danger zone' })).toHaveTextContent('Grace becomes the owner');
    await user.click(screen.getByRole('button', { name: /^transfer$/i }));
    await waitFor(() => expect(fake.transferWorkspace).toHaveBeenCalledWith('w1', 'u2'));
    await waitFor(() => expect(onTransferred).toHaveBeenCalled());
  });
});

describe('DeleteAccountSection', () => {
  it('asks for the password, deletes the account and signs out', async () => {
    fake.deleteAccount.mockResolvedValue(undefined);
    const user = setupUser();
    render(<DeleteAccountSection />);
    await user.click(screen.getByRole('button', { name: /delete account/i }));
    const submit = screen.getByRole('button', { name: /delete my account/i });
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText(/your password/i), 'secret-pass');
    await user.click(submit);
    await waitFor(() => expect(fake.deleteAccount).toHaveBeenCalledWith('secret-pass'));
    await waitFor(() => expect(fake.signOut).toHaveBeenCalled());
  });

  it('lists the shared workspaces that block it and stays signed in', async () => {
    fake.deleteAccount.mockRejectedValue(
      new ClientResponseError({ status: 409, response: { message: 'Transfer or delete the workspaces you share with other people first.', workspaces: [{ id: 'w2', name: 'Studio', personal: false, others: 2 }] }, url: 'http://localhost/api/account' }),
    );
    const user = setupUser();
    render(<DeleteAccountSection />);
    await user.click(screen.getByRole('button', { name: /delete account/i }));
    await user.type(screen.getByLabelText(/your password/i), 'secret-pass');
    await user.click(screen.getByRole('button', { name: /delete my account/i }));
    const list = await screen.findByRole('list', { name: /workspaces to hand over or delete/i });
    expect(list).toHaveTextContent('Studio');
    expect(list).toHaveTextContent('2 other members');
    expect(fake.signOut).not.toHaveBeenCalled();
  });
});
