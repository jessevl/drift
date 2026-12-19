/**
 * @file AppPasswordRow.test.tsx
 * @description The devices and app passwords list: what each row says it is, rename in place, and revoke.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AppPassword } from '@/api/appPasswordsApi';
import { AppPasswordRow } from './AppPasswordRow';

const PHONE: AppPassword = { id: 'd1', name: 'Pixel 9', kind: 'device', platform: 'Android 15', model: 'Pixel 9', grantId: 'g1', created: '2026-12-08 10:00:30.000Z', lastUsed: '2026-12-08 11:00:00.000Z' };
const DAV: AppPassword = { id: 'p1', name: 'MacBook', kind: 'dav', platform: '', model: '', grantId: '', created: '2026-12-01 10:00:00.000Z', lastUsed: '' };

function row(password: AppPassword, onRename = vi.fn().mockResolvedValue(undefined), onRevoke = vi.fn()) {
  render(<ul><AppPasswordRow password={password} onRename={onRename} onRevoke={onRevoke} /></ul>);
  return { onRename, onRevoke };
}

describe('AppPasswordRow', () => {
  it('says what a row is: a phone with its model, or a WebDAV password', () => {
    row(PHONE);
    expect(screen.getByText('Phone, Pixel 9, Android 15')).toBeInTheDocument();
    expect(screen.getByText(/^Used /)).toBeInTheDocument();
  });

  it('marks a dav password and an unused one', () => {
    row(DAV);
    expect(screen.getByText('WebDAV password')).toBeInTheDocument();
    expect(screen.getByText('Never used')).toBeInTheDocument();
  });

  it('renames in place', async () => {
    const { onRename } = row(PHONE);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Pixel 9' }));
    fireEvent.change(screen.getByLabelText('New name'), { target: { value: ' Jelle phone ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onRename).toHaveBeenCalledWith(PHONE, 'Jelle phone'));
    await waitFor(() => expect(screen.queryByLabelText('New name')).not.toBeInTheDocument());
  });

  it('leaves the name alone on cancel, and revokes', () => {
    const { onRename, onRevoke } = row(PHONE);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Pixel 9' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onRename).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke Pixel 9' }));
    expect(onRevoke).toHaveBeenCalledWith(PHONE);
  });
});
