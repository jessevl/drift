/**
 * @file AddPhone.test.tsx
 * @description The "Add a phone" card: a code is made and shown as a QR code and as text with a countdown, the card waits for the device list to show a device of its grant ("Linked: ..."), an unclaimed code expires after five minutes and can be replaced, and a failed request says so.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppPassword } from '@/api/appPasswordsApi';

vi.mock('@/api/appPasswordsApi', () => ({ listAppPasswords: vi.fn() }));
vi.mock('@/api/devicesApi', () => ({ createDeviceGrant: vi.fn() }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<object>()), toastError: vi.fn(), toastSuccess: vi.fn() }));

const { AddPhone } = await import('./AddPhone');
const passwords = await import('@/api/appPasswordsApi');
const devices = await import('@/api/devicesApi');

const NOW = new Date('2026-12-08T10:00:00.000Z');
const CODE = 'Zk3pQ9vXw1LmN7sT0aBcD2eFgH4iJ5kO6rUyVx8WzA_';

function grant(secondsFromNow = 300) {
  return { id: 'g1', code: CODE, expires: new Date(NOW.getTime() + secondsFromNow * 1000).toISOString(), server: 'https://drift.example.net' };
}

const PIXEL: AppPassword = { id: 'd1', name: 'Pixel 9', kind: 'device', platform: 'Android 15', model: 'Pixel 9', grantId: 'g1', created: '2026-12-08 10:00:30.000Z', lastUsed: '' };
const OTHER: AppPassword = { id: 'd0', name: 'Old tablet', kind: 'device', platform: '', model: '', grantId: 'g0', created: '2026-12-01 10:00:00.000Z', lastUsed: '' };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.clearAllMocks();
  vi.mocked(passwords.listAppPasswords).mockResolvedValue([OTHER]);
  vi.mocked(devices.createDeviceGrant).mockResolvedValue(grant());
});
afterEach(() => vi.useRealTimers());

async function open(onList = vi.fn()) {
  render(<AddPhone onList={onList} />);
  fireEvent.click(screen.getByRole('button', { name: 'Add a phone' }));
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  return onList;
}

describe('AddPhone', () => {
  it('shows the QR code, the same link as text, and a countdown', async () => {
    await open();
    expect(devices.createDeviceGrant).toHaveBeenCalledWith({});
    const expected = `drift://link?server=https%3A%2F%2Fdrift.example.net&code=${CODE}`;
    expect(screen.getByLabelText('Link')).toHaveValue(expected);
    expect(screen.getByTestId('qr-code')).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('Expires in 5:00');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(65_000);
    });
    expect(screen.getByRole('timer')).toHaveTextContent('Expires in 3:55');
  });

  it('draws the QR code from the link and nothing else', async () => {
    await open();
    // A version 6 code of the link (101 bytes of text): 41 modules and the quiet zone of four on each side.
    expect(screen.getByTestId('qr-code')).toHaveAttribute('viewBox', '0 0 49 49');
  });

  it('turns to "Linked: <name>" when a device of this grant appears, and passes the list on', async () => {
    const onList = await open();
    vi.mocked(passwords.listAppPasswords).mockResolvedValue([OTHER, PIXEL]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(screen.getByRole('status')).toHaveTextContent('Linked: Pixel 9 (Pixel 9, Android 15)');
    expect(onList).toHaveBeenLastCalledWith([OTHER, PIXEL]);
    expect(screen.queryByTestId('qr-code')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('button', { name: 'Add a phone' })).toBeInTheDocument();
  });

  it('does not take another device for this phone', async () => {
    await open();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(screen.getByTestId('qr-code')).toBeInTheDocument();
    expect(screen.queryByText(/Linked:/)).not.toBeInTheDocument();
  });

  it('expires after five minutes and offers a new code', async () => {
    await open();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(301_000);
    });
    expect(screen.getByRole('status')).toHaveTextContent('This code has expired');
    expect(screen.queryByTestId('qr-code')).not.toBeInTheDocument();
    vi.mocked(devices.createDeviceGrant).mockResolvedValue({ ...grant(), id: 'g2', code: 'second-code' });
    fireEvent.click(screen.getByRole('button', { name: 'Make a new code' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByLabelText('Link')).toHaveValue('drift://link?server=https%3A%2F%2Fdrift.example.net&code=second-code');
  });

  it('keeps polling stopped once cancelled', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    vi.mocked(passwords.listAppPasswords).mockClear();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(passwords.listAppPasswords).not.toHaveBeenCalled();
  });

  it('says so when the code could not be made', async () => {
    vi.mocked(devices.createDeviceGrant).mockRejectedValue(new Error('offline'));
    render(<AddPhone onList={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a phone' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not make a link code');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
