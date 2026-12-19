/**
 * @file TimeZoneSection.test.tsx
 * @description Tests Settings, Account, Time zone: Automatic shows the browser's zone and is the default, the search narrows the list, choosing a zone saves it and refreshes the Memories cards, choosing Automatic clears it.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/timeZone', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/timeZone')>()),
  browserTimeZone: () => 'Europe/Lisbon',
  allTimeZones: () => ['UTC', 'America/New_York', 'Asia/Tokyo', 'Europe/Lisbon'],
}));

const { TimeZoneSection } = await import('./TimeZoneSection');
const { useAuthStore } = await import('@/stores/authStore');
const { useMemoriesStore } = await import('@/stores/memoriesStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const updateProfile = vi.fn();
const load = vi.fn();

beforeEach(() => {
  updateProfile.mockReset().mockResolvedValue(undefined);
  load.mockReset().mockResolvedValue(undefined);
  useAuthStore.setState({ updateProfile, user: { id: 'u1', email: 'a@b.c', name: 'A', avatar: '', verified: true, timezone: '', theme: 'system', defaultWorkspace: 'w' } });
  useMemoriesStore.setState({ load, all: {} });
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
});

describe('TimeZoneSection', () => {
  it('offers Automatic with the browser zone, selected by default', () => {
    render(<TimeZoneSection />);
    fireEvent.click(screen.getByRole('button', { name: /Time zone/ }));
    const automatic = screen.getByRole('option', { name: 'Automatic (Europe/Lisbon)' });
    expect(automatic).toHaveAttribute('aria-selected', 'true');
  });

  it('searches the list and saves the chosen zone, then refreshes the memories', async () => {
    render(<TimeZoneSection />);
    fireEvent.click(screen.getByRole('button', { name: /Time zone/ }));
    fireEvent.change(screen.getByLabelText('Search time zones'), { target: { value: 'tokyo' } });
    expect(screen.queryByRole('option', { name: /Automatic/ })).toBeNull();
    expect(screen.queryByRole('option', { name: 'Europe/Lisbon' })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'Asia/Tokyo' }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ timezone: 'Asia/Tokyo' }));
    await waitFor(() => expect(load).toHaveBeenCalledWith('w', false));
  });

  it('clears the zone when Automatic is chosen again', async () => {
    useAuthStore.setState({ user: { id: 'u1', email: 'a@b.c', name: 'A', avatar: '', verified: true, timezone: 'Asia/Tokyo', theme: 'system', defaultWorkspace: 'w' } });
    render(<TimeZoneSection />);
    fireEvent.click(screen.getByRole('button', { name: /Time zone/ }));
    expect(screen.getByRole('option', { name: 'Asia/Tokyo' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('option', { name: /Automatic/ }));
    await waitFor(() => expect(updateProfile).toHaveBeenCalledWith({ timezone: '' }));
  });
});
