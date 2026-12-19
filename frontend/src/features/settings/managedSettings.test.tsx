/**
 * @file managedSettings.test.tsx
 * @description Settings under Yard: Profile and Sign-in show locked rows with "Change in Yard" (the owner keeps a password row), and the household workspace's members get the Yard strip, "Add person in Yard" and read-only roles while other workspaces keep their invite form.
 */
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@frameer/shell/useShellMode', () => ({ useIsMobile: () => false }));
vi.mock('@/api/membersApi', () => ({ fetchMembers: vi.fn(), inviteMember: vi.fn(), setMemberRole: vi.fn(), removeMember: vi.fn() }));
vi.mock('@/app/shell/signOut', () => ({ signOut: vi.fn() }));
vi.mock('./TimeZoneSection', () => ({ TimeZoneSection: () => null }));

const members = await import('@/api/membersApi');
const { ProfileSettings } = await import('./ProfileSettings');
const { SignInSettings } = await import('./security/SignInSettings');
const { MembersSettings } = await import('./MembersSettings');
const { useAuthStore } = await import('@/stores/authStore');
const { useSuiteStore } = await import('@/stores/suiteStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const YARD = 'https://box.local';

function setMe(me: { owner: boolean; admin: boolean; household: string }) {
  useSuiteStore.setState({ info: { managed: true, yardUrl: YARD, clientId: 'drift', public: false }, infoLoaded: true, me, meFor: 'u1' });
}

beforeEach(() => {
  useAuthStore.setState({ user: { id: 'u1', email: 'sanne@example.com', name: 'Sanne', avatar: '', verified: true, timezone: '', theme: 'system', defaultWorkspace: 'w' } });
  useWorkspaceStore.setState({ currentWorkspaceId: 'w', currentWorkspace: { id: 'w', name: 'Verbeek', owner: 'u2', isPersonal: false, storageUsed: 0, rootCount: 0, role: 'owner' } });
  vi.mocked(members.fetchMembers).mockResolvedValue([
    { id: 'm1', user: 'u1', role: 'owner', name: 'Sanne', email: 'sanne@example.com' },
    { id: 'm2', user: 'u3', role: 'member', name: 'Mila', email: 'mila@example.com' },
  ]);
});

describe('Profile and sign-in under Yard', () => {
  it('locks name, e-mail, password and two-step for a member, with the link to Yard', () => {
    setMe({ owner: false, admin: false, household: 'w' });
    render(
      <>
        <ProfileSettings />
        <SignInSettings />
      </>,
    );
    const rows = screen.getAllByTestId('locked-row');
    expect(rows).toHaveLength(3);
    for (const link of screen.getAllByRole('link', { name: /Change in Yard/ })) expect(link).toHaveAttribute('href', `${YARD}/account`);
    expect(screen.queryByRole('button', { name: /Update password/ })).toBeNull();
    expect(screen.queryByText('Change e-mail address')).toBeNull();
  });

  it('keeps the owner’s own password row', () => {
    setMe({ owner: true, admin: true, household: 'w' });
    render(
      <>
        <ProfileSettings />
        <SignInSettings />
      </>,
    );
    expect(screen.getAllByTestId('locked-row')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Change password' })).toBeVisible();
  });
});

describe('MembersSettings under Yard', () => {
  it('manages the household’s people in Yard: strip, link, read-only roles', async () => {
    setMe({ owner: true, admin: true, household: 'w' });
    render(<MembersSettings />);
    await screen.findAllByTestId('member-row');
    expect(screen.getByText('People are managed in Yard.')).toBeVisible();
    expect(screen.getByRole('link', { name: /Add person in Yard/ })).toHaveAttribute('href', `${YARD}/people`);
    expect(screen.queryByLabelText('E-mail address')).toBeNull();
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    expect(screen.queryByLabelText(/Role of/)).toBeNull();
  });

  it('leaves another workspace’s invite form alone', async () => {
    setMe({ owner: true, admin: true, household: 'other' });
    render(<MembersSettings />);
    await screen.findAllByTestId('member-row');
    expect(screen.getByRole('button', { name: /Invite/ })).toBeVisible();
    expect(screen.queryByRole('link', { name: /Add person in Yard/ })).toBeNull();
  });
});
