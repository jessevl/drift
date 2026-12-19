/**
 * @file SettingsPage.test.tsx
 * @description Tests a settings page (its icon tile, title, the line under it and the section's body), the appearance and focus-timer settings, the sign-in page, and the members list with the owner's invite form.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@frameer/shell/useShellMode', () => ({ useIsMobile: () => false }));
vi.mock('@frameer/hooks/useMobileDetection', () => ({ useIsTouch: () => false, useIsMobile: () => false }));
vi.mock('@/api/photoFoldersApi', () => ({ fetchPhotoFolders: vi.fn(async () => ({ folders: [], isDefault: true, canManage: false })), savePhotoFolders: vi.fn(), subscribeToPhotoFolders: vi.fn(() => () => undefined) }));
vi.mock('@/api/membersApi', () => ({ fetchMembers: vi.fn(), inviteMember: vi.fn(), setMemberRole: vi.fn(), removeMember: vi.fn() }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastSuccess: vi.fn(), toastError: vi.fn() }));
const signOut = vi.hoisted(() => vi.fn());
vi.mock('@/app/shell/signOut', () => ({ signOut }));
vi.mock('./security/AppPasswordsSettings', () => ({ AppPasswordsSettings: () => <p>App passwords body</p> }));
vi.mock('./storage/StorageSettings', () => ({ StorageSettings: () => <p>Storage body</p> }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));

const members = await import('@/api/membersApi');
const { SettingsPage } = await import('./SettingsPage');
const { SETTINGS_GROUPS } = await import('./sections');
const { useAuthStore } = await import('@/stores/authStore');
const { usePomodoroStore, DEFAULT_POMODORO_SETTINGS } = await import('@/stores/pomodoroStore');
const { useSettingsStore } = await import('@/stores/settingsStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const owner = { id: 'm1', user: 'u1', role: 'owner' as const, name: 'Jelle', email: 'jelle@verbeek.example' };
const mila = { id: 'm2', user: 'u2', role: 'member' as const, name: 'Mila', email: 'mila@example.com' };

beforeEach(() => {
  navigate.mockReset();
  useAuthStore.setState({ user: { id: 'u1', email: 'jelle@verbeek.example', name: 'Jelle', avatar: '', verified: true, timezone: '', theme: 'system', defaultWorkspace: 'w' } });
  useWorkspaceStore.setState({ currentWorkspaceId: 'w', currentWorkspace: { id: 'w', name: 'Team', owner: 'u1', isPersonal: false, storageUsed: 0, rootCount: 0, role: 'owner' } });
  usePomodoroStore.setState({ settings: DEFAULT_POMODORO_SETTINGS });
  vi.mocked(members.fetchMembers).mockResolvedValue([owner, mila]);
  vi.mocked(members.inviteMember).mockReset().mockResolvedValue();
  vi.mocked(members.removeMember).mockReset().mockResolvedValue();
  vi.mocked(members.setMemberRole).mockReset().mockResolvedValue();
});

describe('SettingsPage', () => {
  it('shows the section under its title and the line under it', () => {
    render(<SettingsPage section="storage" />);
    expect(screen.getByRole('heading', { level: 1, name: /^Storage$/ })).toHaveAttribute('id', 'stage-title');
    expect(screen.getByText(/What takes up space/)).toBeInTheDocument();
    expect(screen.getByText('Storage body')).toBeInTheDocument();
  });

  it('opens every section under its title, with a neutral icon tile hidden from assistive technology', () => {
    for (const group of SETTINGS_GROUPS) {
      for (const page of group.sections) {
        const { container, unmount } = render(<SettingsPage section={page.id} />);
        expect(screen.getByRole('heading', { level: 1, name: page.label })).toBeInTheDocument();
        expect(screen.getByText(page.description)).toBeInTheDocument();
        expect(container.querySelector('header [aria-hidden="true"]')).not.toBeNull();
        unmount();
      }
    }
  });

  it('starts a section over when another opens', () => {
    const { rerender } = render(<SettingsPage section="devices" />);
    expect(screen.getByText('App passwords body')).toBeInTheDocument();
    rerender(<SettingsPage section="storage" />);
    expect(screen.queryByText('App passwords body')).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: /^Storage$/ })).toBeInTheDocument();
  });

  it('shows who is signed in on Sign-in and security and signs out from there', async () => {
    render(<SettingsPage section="sign-in" />);
    expect(await screen.findByTestId('signed-in-as')).toHaveTextContent('jelle@verbeek.example');
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalled();
  });

  it('shows the keyboard shortcuts on their page', () => {
    render(<SettingsPage section="shortcuts" />);
    expect(screen.getByTestId('shortcuts-sheet')).toHaveTextContent('Open search and commands');
  });

  it('saves the theme and the recent count', () => {
    render(<SettingsPage section="appearance" />);
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(useSettingsStore.getState().theme).toBe('dark');
    fireEvent.click(screen.getByRole('radio', { name: '8' }));
    expect(useSettingsStore.getState().sidebar.recentItemsCount).toBe(8);
  });

  it('picks the theme card and the density, and marks the chosen ones pressed', () => {
    useSettingsStore.setState({ theme: 'system', density: 'comfortable' });
    render(<SettingsPage section="appearance" />);
    expect(screen.getByRole('button', { name: 'Match the system' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    expect(useSettingsStore.getState().density).toBe('compact');
    expect(screen.getByRole('button', { name: 'Compact' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Comfortable' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('changes the focus timer lengths', () => {
    render(<SettingsPage section="focus" />);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Work' }), { target: { value: '40' } });
    expect(usePomodoroStore.getState().settings.workDuration).toBe(40);
    fireEvent.click(screen.getByRole('button', { name: 'More short break' }));
    expect(usePomodoroStore.getState().settings.breakDuration).toBe(DEFAULT_POMODORO_SETTINGS.breakDuration + 1);
  });
});

describe('MembersSettings', () => {
  it('lists the members and lets the owner invite, change a role and remove', async () => {
    render(<SettingsPage section="members" />);
    const list = await screen.findByTestId('members-list');
    await waitFor(() => expect(within(list).getAllByTestId('member-row')).toHaveLength(2));
    expect(list).toHaveTextContent('Jelle');
    expect(list).toHaveTextContent('(you)');
    expect(screen.getByTestId('members-count')).toHaveTextContent('2');

    fireEvent.click(screen.getByRole('button', { name: /Invite/ }));
    fireEvent.change(screen.getByLabelText('E-mail address'), { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
    await waitFor(() => expect(members.inviteMember).toHaveBeenCalledWith('w', 'new@example.com', 'member'));

    fireEvent.click(screen.getByRole('button', { name: 'Change Mila' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Mila' }));
    await waitFor(() => expect(members.removeMember).toHaveBeenCalledWith('m2'));
    await waitFor(() => expect(screen.queryByText('Mila')).toBeNull());
  });

  it('hides the controls from people who are not the owner', async () => {
    useWorkspaceStore.setState({ currentWorkspace: { id: 'w', name: 'Team', owner: 'u2', isPersonal: false, storageUsed: 0, rootCount: 0, role: 'member' } });
    render(<SettingsPage section="members" />);
    await screen.findAllByTestId('member-row');
    expect(screen.queryByRole('button', { name: /Invite/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Change Mila/ })).toBeNull();
  });

  it('reports a failed invite with the server’s words', async () => {
    const { toastError } = await import('@frameer/components');
    const { ClientResponseError } = await import('pocketbase');
    vi.mocked(members.inviteMember).mockRejectedValue(new ClientResponseError({ status: 404, response: { message: 'User not found with that email', data: {} } }));
    render(<SettingsPage section="members" />);
    await screen.findAllByTestId('member-row');
    fireEvent.click(screen.getByRole('button', { name: /Invite/ }));
    fireEvent.change(screen.getByLabelText('E-mail address'), { target: { value: 'nobody@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(expect.stringContaining('User not found')));
  });
});
