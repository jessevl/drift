/**
 * @file AppPasswordsSettings.test.tsx
 * @description Tests the app passwords settings: the list with last-used times, creating one (secret shown with address and user name, then dismissed) and revoking.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppPassword } from '@/api/appPasswordsApi';

vi.mock('@/api/appPasswordsApi', () => ({ listAppPasswords: vi.fn(), createAppPassword: vi.fn(), revokeAppPassword: vi.fn(), renameAppPassword: vi.fn() }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<object>()), toastError: vi.fn(), toastSuccess: vi.fn() }));

const { AppPasswordsSettings } = await import('./AppPasswordsSettings');
const api = await import('@/api/appPasswordsApi');

const MACBOOK: AppPassword = { id: 'p1', name: 'MacBook Finder', kind: 'dav', platform: '', model: '', grantId: '', created: '2026-01-01 10:00:00.000Z', lastUsed: '' };
const PHONE: AppPassword = { id: 'p2', name: 'Phone', kind: 'dav', platform: '', model: '', grantId: '', created: '2026-01-01 10:00:00.000Z', lastUsed: '2026-01-02 10:00:00.000Z' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.listAppPasswords).mockResolvedValue([MACBOOK, PHONE]);
});

describe('AppPasswordsSettings', () => {
  it('lists the passwords and says which were never used', async () => {
    render(<AppPasswordsSettings workspaceId="w1" />);
    expect(await screen.findByText('MacBook Finder')).toBeInTheDocument();
    expect(screen.getByText('Never used')).toBeInTheDocument();
    expect(screen.getByText(/^Used /)).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    vi.mocked(api.listAppPasswords).mockResolvedValue([]);
    render(<AppPasswordsSettings workspaceId="w1" />);
    expect(await screen.findByText('No app passwords yet.')).toBeInTheDocument();
  });

  it('creates a password and shows the secret once with the address and user name', async () => {
    vi.mocked(api.createAppPassword).mockResolvedValue({ id: 'p3', name: 'Laptop', password: 'p3.secretsecret', username: 'me@example.com' });
    render(<AppPasswordsSettings workspaceId="w1" />);
    await within(screen.getByTestId('app-passwords')).findByText('Phone');

    fireEvent.click(screen.getByRole('button', { name: /New app password/ }));
    const create = screen.getByRole('button', { name: 'Create password' });
    expect(create).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Laptop ' } });
    fireEvent.click(create);

    const box = await screen.findByRole('region', { name: 'New app password' });
    expect(api.createAppPassword).toHaveBeenCalledWith('Laptop');
    expect(box).toHaveTextContent('shown only once');
    expect(screen.getByLabelText('Password')).toHaveValue('p3.secretsecret');
    expect(screen.getByLabelText('User name')).toHaveValue('me@example.com');
    expect(screen.getByLabelText('Server address')).toHaveValue(`${window.location.origin}/dav/w1/`);

    fireEvent.click(screen.getByRole('button', { name: 'I have copied it' }));
    expect(screen.queryByRole('region', { name: 'New app password' })).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('p3.secretsecret')).not.toBeInTheDocument();
  });

  it('revokes a password and reloads the list', async () => {
    vi.mocked(api.revokeAppPassword).mockResolvedValue();
    render(<AppPasswordsSettings workspaceId="w1" />);
    const list = screen.getByTestId('app-passwords');
    await within(list).findByText('Phone');
    vi.mocked(api.listAppPasswords).mockResolvedValue([MACBOOK]);

    fireEvent.click(screen.getByRole('button', { name: 'Revoke Phone' }));
    await waitFor(() => expect(api.revokeAppPassword).toHaveBeenCalledWith('p2'));
    await waitFor(() => expect(within(list).queryByText('Phone')).not.toBeInTheDocument());
  });
});
