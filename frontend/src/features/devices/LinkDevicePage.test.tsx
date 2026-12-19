/**
 * @file LinkDevicePage.test.tsx
 * @description The hand-off page: a valid request shows the device and the account and makes nothing until Link is pressed; Link makes a grant bound to the challenge and leaves for the exact `drift://link?server=...&code=...`; Cancel leaves for `drift://link?error=cancelled`; a wrong `return`, a bad challenge or a frame is refused without any redirect; a failed grant says so and stays.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const leaveTo = vi.hoisted(() => vi.fn());
const createDeviceGrant = vi.hoisted(() => vi.fn());
vi.mock('./navigate', () => ({ leaveTo }));
vi.mock('@/api/devicesApi', () => ({ createDeviceGrant }));
vi.mock('@/features/auth/DriftAuthShell', () => ({
  DriftAuthShell: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));

import { useAuthStore } from '@/stores/authStore';
import { LinkDevicePage } from './LinkDevicePage';

const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
const CODE = 'Zk3pQ9vXw1LmN7sT0aBcD2eFgH4iJ5kO6rUyVx8WzA_';

function openWith(search: string) {
  window.history.replaceState(null, '', `/link-device${search}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ user: { id: 'u1', email: 'jelle@example.com', name: 'Jelle', avatar: '', verified: true, timezone: '', theme: 'system', defaultWorkspace: '' } });
  createDeviceGrant.mockResolvedValue({ id: 'g1', code: CODE, expires: '2026-12-08T10:05:00Z', server: 'https://drift.example.net' });
});
afterEach(() => window.history.replaceState(null, '', '/'));

describe('LinkDevicePage', () => {
  it('shows the device, the account and what linking means, and makes nothing by itself', () => {
    openWith(`?challenge=${CHALLENGE}&name=Pixel%209&return=drift://link`);
    render(<LinkDevicePage />);
    expect(screen.getByRole('heading', { name: 'Link this phone?' })).toBeInTheDocument();
    expect(screen.getByText('Pixel 9')).toBeInTheDocument();
    expect(screen.getByText('Jelle (jelle@example.com)')).toBeInTheDocument();
    expect(screen.getByText(/full access to this account/)).toBeInTheDocument();
    expect(createDeviceGrant).not.toHaveBeenCalled();
    expect(leaveTo).not.toHaveBeenCalled();
  });

  it('Link makes a grant with the challenge and leaves for the exact address', async () => {
    openWith(`?challenge=${CHALLENGE}&name=Pixel%209&return=drift%3A%2F%2Flink`);
    render(<LinkDevicePage />);
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    await waitFor(() => expect(leaveTo).toHaveBeenCalledTimes(1));
    expect(createDeviceGrant).toHaveBeenCalledWith({ name: 'Pixel 9', challenge: CHALLENGE });
    expect(leaveTo).toHaveBeenCalledWith(`drift://link?server=https%3A%2F%2Fdrift.example.net&code=${CODE}`);
    expect(await screen.findByRole('status')).toHaveTextContent('Opening Drift on your phone');
    fireEvent.click(screen.getByRole('button', { name: 'Open Drift on the phone' }));
    expect(leaveTo).toHaveBeenLastCalledWith(`drift://link?server=https%3A%2F%2Fdrift.example.net&code=${CODE}`);
  });

  it('Cancel leaves for the cancelled answer and makes no grant', () => {
    openWith(`?challenge=${CHALLENGE}&return=drift://link`);
    render(<LinkDevicePage />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(leaveTo).toHaveBeenCalledWith('drift://link?error=cancelled');
    expect(createDeviceGrant).not.toHaveBeenCalled();
  });

  it('names an unnamed phone and shortens a long name', () => {
    openWith(`?challenge=${CHALLENGE}&return=drift://link`);
    const { unmount } = render(<LinkDevicePage />);
    expect(screen.getByText('My phone')).toBeInTheDocument();
    unmount();
    openWith(`?challenge=${CHALLENGE}&return=drift://link&name=${'x'.repeat(300)}`);
    render(<LinkDevicePage />);
    expect(screen.getByText('x'.repeat(100))).toBeInTheDocument();
  });

  it.each([
    ['another return address', `?challenge=${CHALLENGE}&return=https://evil.example/steal`],
    ['a longer drift address', `?challenge=${CHALLENGE}&return=drift://link/../evil`],
    ['a return with a query', `?challenge=${CHALLENGE}&return=drift://link?x=1`],
    ['another scheme', `?challenge=${CHALLENGE}&return=javascript:alert(1)`],
    ['no return', `?challenge=${CHALLENGE}`],
    ['no challenge', '?return=drift://link'],
    ['a short challenge', '?challenge=abc&return=drift://link'],
    ['a challenge with padding', `?challenge=${CHALLENGE}=&return=drift://link`],
  ])('refuses %s without any redirect', (_name, search) => {
    openWith(search);
    render(<LinkDevicePage />);
    expect(screen.getByRole('heading', { name: 'This link cannot be used' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Link' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(leaveTo).not.toHaveBeenCalled();
    expect(createDeviceGrant).not.toHaveBeenCalled();
  });

  it('says so and stays when the grant fails', async () => {
    createDeviceGrant.mockRejectedValue(new Error('offline'));
    openWith(`?challenge=${CHALLENGE}&return=drift://link`);
    render(<LinkDevicePage />);
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(leaveTo).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Link' })).toBeEnabled();
  });

  it('does nothing inside a frame', () => {
    openWith(`?challenge=${CHALLENGE}&return=drift://link`);
    const spy = vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window);
    render(<LinkDevicePage />);
    spy.mockRestore();
    expect(screen.getByText('This page cannot be shown inside another page.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Link' })).not.toBeInTheDocument();
  });
});
