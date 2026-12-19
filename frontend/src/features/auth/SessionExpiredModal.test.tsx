/**
 * @file SessionExpiredModal.test.tsx
 * @description Tests the session-expired prompt: it offers a reconnect first and a new sign-in once reconnecting fails.
 */
import { render, screen } from '@testing-library/react';
import { setupUser } from '@/test-utils/user';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const authRefresh = vi.hoisted(() => vi.fn());
vi.mock('@/api', () => ({ pb: { collection: () => ({ authRefresh }) } }));

import { SessionExpiredModal } from './SessionExpiredModal';

beforeEach(() => vi.clearAllMocks());

describe('SessionExpiredModal', () => {
  it('renders nothing while closed', () => {
    render(<SessionExpiredModal isOpen={false} onSignIn={vi.fn()} />);
    expect(screen.queryByText(/session has expired/i)).not.toBeInTheDocument();
  });

  it('offers to reconnect first, then to sign in when that fails', async () => {
    authRefresh.mockRejectedValue(new Error('expired'));
    const onSignIn = vi.fn();
    const user = setupUser();
    render(<SessionExpiredModal isOpen onSignIn={onSignIn} />);

    expect(screen.getByText(/session has expired/i)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /reconnect/i }));
    expect(authRefresh).toHaveBeenCalledOnce();

    await user.click(await screen.findByRole('button', { name: /^sign in$/i }));
    expect(onSignIn).toHaveBeenCalledOnce();
  });
});
