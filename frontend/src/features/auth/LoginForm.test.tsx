/**
 * @file LoginForm.test.tsx
 * @description Tests the sign-in screen: signing in, showing a failure, registration only when the server allows it, and asking for a reset e-mail.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { setupUser } from '@/test-utils/user';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  keep: vi.fn(),
  users: { authWithPassword: vi.fn(), create: vi.fn(), requestVerification: vi.fn() },
}));

vi.mock('@/api', () => ({
  pb: { collection: () => fake.users, authStore: { record: null, clear: vi.fn() } },
  isAuthenticated: () => false,
  getCurrentUserId: () => null,
  onAuthChange: vi.fn(),
  setKeepSignedIn: fake.keep,
}));

import { useAuthStore } from '@/stores/authStore';
import { useConfigStore } from '@/stores/configStore';
import { LoginForm } from './LoginForm';

const RECORD = { id: 'u1', email: 'a@b.co', name: 'Ada' };

function setRegistration(open: boolean) {
  useConfigStore.setState({ config: { version: '1', serverName: '', registrationOpen: open, features: [] } });
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: null, isLoading: false, error: null });
  setRegistration(false);
});

describe('LoginForm', () => {
  it('shows the welcome heading and a masked password field', () => {
    render(<LoginForm />);
    expect(screen.getByRole('heading', { name: /welcome back/i })).toBeVisible();
    expect(screen.getByLabelText(/^password$/i)).toHaveAttribute('type', 'password');
  });

  it('names the server and its version in the status chip', () => {
    useConfigStore.setState({ config: { ...useConfigStore.getState().config, version: '0.9', serverName: 'drift.home' }, isLoading: false, error: null });
    render(<LoginForm />);
    expect(screen.getByTestId('server-status')).toHaveTextContent('drift.home · online · v0.9');
  });

  it('signs in with the typed credentials', async () => {
    fake.users.authWithPassword.mockResolvedValue({ record: RECORD });
    const user = setupUser();
    render(<LoginForm />);

    const submit = screen.getByRole('button', { name: /^sign in$/i });
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText(/email address/i), 'A@B.co');
    await user.type(screen.getByLabelText(/^password$/i), 'secret-pass');
    await user.click(submit);

    await waitFor(() => expect(fake.users.authWithPassword).toHaveBeenCalledWith('a@b.co', 'secret-pass'));
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe('u1'));
  });

  it('shows the failure in the form', async () => {
    fake.users.authWithPassword.mockRejectedValue(new Error('Failed to authenticate.'));
    const user = setupUser();
    render(<LoginForm />);
    await user.type(screen.getByLabelText(/email address/i), 'a@b.co');
    await user.type(screen.getByLabelText(/^password$/i), 'wrong-pass');
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to authenticate.');
  });

  it('offers registration only when the server allows it', async () => {
    const user = setupUser();
    const { unmount } = render(<LoginForm />);
    expect(screen.queryByRole('button', { name: /create an account/i })).not.toBeInTheDocument();
    unmount();

    setRegistration(true);
    render(<LoginForm />);
    await user.click(screen.getByRole('button', { name: /create an account/i }));
    expect(screen.getByRole('heading', { name: /create an account/i })).toBeVisible();
  });

  it('checks the new password before it asks the server', async () => {
    setRegistration(true);
    const user = setupUser();
    render(<LoginForm />);
    await user.click(screen.getByRole('button', { name: /create an account/i }));
    await user.type(screen.getByLabelText(/^name$/i), 'Ada');
    await user.type(screen.getByLabelText(/email address/i), 'a@b.co');
    await user.type(screen.getByLabelText(/^password$/i), 'short');
    await user.type(screen.getByLabelText(/confirm password/i), 'different');
    fireEvent.submit(screen.getByRole('button', { name: /create account/i }).closest('form') as HTMLFormElement);
    expect(await screen.findByRole('alert')).toHaveTextContent(/do not match/i);
    expect(fake.users.create).not.toHaveBeenCalled();
  });

  it('has no reset form and says whom to ask when the password is forgotten', () => {
    render(<LoginForm />);
    expect(screen.queryByRole('button', { name: /forgot password/i })).toBeNull();
    expect(screen.getByText(/ask the person who runs this server to reset it/i)).toBeVisible();
  });

  it('keeps the session by default and stores it for the tab only when the box is unchecked', async () => {
    fake.users.authWithPassword.mockResolvedValue({ record: RECORD });
    const user = setupUser();
    render(<LoginForm />);
    const box = screen.getByRole('checkbox', { name: /keep me signed in/i });
    expect(box).toBeChecked();
    await user.type(screen.getByLabelText(/email address/i), 'a@b.co');
    await user.type(screen.getByLabelText(/^password$/i), 'secret-pass');
    await user.click(box);
    await user.click(screen.getByRole('button', { name: /^sign in$/i }));
    await waitFor(() => expect(fake.users.authWithPassword).toHaveBeenCalled());
    expect(fake.keep).toHaveBeenLastCalledWith(false);
  });

  it('explains how to get an invite, with the operator contact when one is set', async () => {
    useConfigStore.setState({ config: { ...useConfigStore.getState().config, contact: 'admin@example.com' } });
    const user = setupUser();
    render(<LoginForm />);
    await user.click(screen.getByRole('button', { name: /ask for an invite/i }));
    expect(screen.getByRole('heading', { name: /ask for an invite/i })).toBeVisible();
    expect(screen.getByTestId('invite-help')).toHaveTextContent(/does not take sign-ups/i);
    expect(screen.getByRole('link', { name: 'admin@example.com' })).toHaveAttribute('href', 'mailto:admin@example.com');
    await user.click(screen.getByRole('button', { name: /back to sign in/i }));
    expect(screen.getByRole('heading', { name: /welcome back/i })).toBeVisible();
  });
});
