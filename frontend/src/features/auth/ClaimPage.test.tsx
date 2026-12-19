/**
 * @file ClaimPage.test.tsx
 * @description Tests the setup claim page: a good link shows the person and takes a password, a used or expired link says so.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { setupUser } from '@/test-utils/user';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ getClaim: vi.fn(), acceptClaim: vi.fn() }));

vi.mock('@/api/claimApi', () => ({ getClaim: fake.getClaim, acceptClaim: fake.acceptClaim, isClaimGone: (e: unknown) => e instanceof Error && e.message === 'gone' }));

import { ClaimPage } from './ClaimPage';

beforeEach(() => vi.clearAllMocks());

describe('ClaimPage', () => {
  it('under Yard shows no password field and opens Drift with one button', async () => {
    fake.getClaim.mockResolvedValue({ name: 'Jelle', email: 'jelle@example.com', householdName: 'Verbeek', createOwner: false, managed: true });
    fake.acceptClaim.mockResolvedValue(undefined);
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace });
    const user = setupUser();
    render(<ClaimPage token="abc" />);
    expect(await screen.findByRole('heading', { name: /Welcome, Jelle/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.getByText(/Verbeek is ready/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Open Drift/ }));
    await waitFor(() => expect(fake.acceptClaim).toHaveBeenCalledWith('abc', undefined, undefined));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    vi.unstubAllGlobals();
  });

  it('welcomes the person and sends the chosen password', async () => {
    fake.getClaim.mockResolvedValue({ name: 'Jelle', email: 'jelle@example.com', householdName: 'Verbeek', createOwner: false, managed: false });
    fake.acceptClaim.mockResolvedValue(undefined);
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace });
    const user = setupUser();
    render(<ClaimPage token="abc" />);
    expect(await screen.findByRole('heading', { name: /Welcome, Jelle/ })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Password'), 'a long password');
    await user.click(screen.getByRole('button', { name: /Open Drift/ }));
    await waitFor(() => expect(fake.acceptClaim).toHaveBeenCalledWith('abc', 'a long password', undefined));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    vi.unstubAllGlobals();
  });

  it('refuses a password over 71 bytes without calling the server', async () => {
    fake.getClaim.mockResolvedValue({ name: 'Jelle', email: 'jelle@example.com', householdName: 'Verbeek', createOwner: false, managed: false });
    const user = setupUser();
    render(<ClaimPage token="abc" />);
    await screen.findByRole('heading', { name: /Welcome, Jelle/ });
    await user.type(screen.getByLabelText('Password'), 'é'.repeat(36));
    await user.click(screen.getByRole('button', { name: /Open Drift/ }));
    expect(await screen.findByText(/at most 71 bytes/)).toBeInTheDocument();
    expect(fake.acceptClaim).not.toHaveBeenCalled();
  });

  it('says so for a link that is used or expired', async () => {
    fake.getClaim.mockRejectedValue(new Error('gone'));
    render(<ClaimPage token="abc" />);
    expect(await screen.findByRole('heading', { name: /done its job/ })).toBeInTheDocument();
  });

  it('asks the standalone owner for name and address too', async () => {
    fake.getClaim.mockResolvedValue({ name: '', email: '', householdName: '', createOwner: true, managed: false });
    fake.acceptClaim.mockResolvedValue(undefined);
    vi.stubGlobal('location', { ...window.location, replace: vi.fn() });
    const user = setupUser();
    render(<ClaimPage token="abc" />);
    await screen.findByRole('heading', { name: /Welcome to Drift/ });
    await user.type(screen.getByLabelText('Name'), 'Jelle');
    await user.type(screen.getByLabelText('Email address'), 'jelle@example.com');
    await user.type(screen.getByLabelText('Password'), 'a long password');
    await user.click(screen.getByRole('button', { name: /Open Drift/ }));
    await waitFor(() => expect(fake.acceptClaim).toHaveBeenCalledWith('abc', 'a long password', { email: 'jelle@example.com', name: 'Jelle' }));
    vi.unstubAllGlobals();
  });
});
