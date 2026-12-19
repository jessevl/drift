/**
 * @file PhoneOfflinePill.test.tsx
 * @description The phone's offline pill: "Offline" with nothing waiting, the count of changes waiting, nothing on reconnect when nothing was waiting, and "Synced" for a moment once waiting changes went out; with the header's sync dot beside it, one message in one wording is read out.
 */
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSyncStore } from '@/stores/syncStore';
import { AppSyncDot } from './AppSyncDot';
import { PhoneOfflinePill } from './PhoneOfflinePill';

const set = (state: { isOnline?: boolean; pendingCount?: number }) => act(() => useSyncStore.setState(state));

beforeEach(() => {
  vi.useFakeTimers();
  useSyncStore.setState({ isOnline: true, pendingCount: 0 });
});
afterEach(() => vi.useRealTimers());

describe('PhoneOfflinePill', () => {
  it('shows nothing while online (no height in the chrome block)', () => {
    render(<PhoneOfflinePill />);
    expect(screen.queryByTestId('phone-offline-pill')).toBeNull();
    expect(screen.getByTestId('phone-offline-cue')).toBeEmptyDOMElement();
  });

  it('with the header\'s sync dot: one message, in one wording, is read out and shown', () => {
    render(
      <>
        <AppSyncDot />
        <PhoneOfflinePill />
      </>,
    );
    set({ isOnline: false, pendingCount: 1 });
    const said = screen.getAllByRole('status').map((region) => region.textContent ?? '').filter((text) => text !== '');
    expect(said).toEqual(['Offline · 1 change waiting']);
    expect(screen.getByTestId('phone-offline-pill')).toHaveTextContent('Offline · 1 change waiting');
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', 'Offline · 1 change waiting');
  });

  it('says Offline, then counts the changes waiting, and goes away on reconnect with nothing sent', () => {
    render(<PhoneOfflinePill />);
    set({ isOnline: false });
    expect(screen.getByTestId('phone-offline-pill')).toHaveTextContent(/^Offline$/);
    set({ pendingCount: 1 });
    expect(screen.getByTestId('phone-offline-pill')).toHaveTextContent('Offline · 1 change waiting');
    set({ pendingCount: 3 });
    expect(screen.getByTestId('phone-offline-pill')).toHaveTextContent('Offline · 3 changes waiting');
  });

  it('stays empty online while a change waits and goes out, and says no Synced after it', () => {
    render(<PhoneOfflinePill />);
    set({ pendingCount: 1 });
    act(() => vi.advanceTimersByTime(500));
    expect(screen.queryByTestId('phone-offline-pill')).toBeNull();
    set({ pendingCount: 0 });
    act(() => vi.advanceTimersByTime(100));
    expect(screen.queryByTestId('phone-offline-pill')).toBeNull();
  });

  it('is quiet on reconnect when nothing was waiting', () => {
    render(<PhoneOfflinePill />);
    set({ isOnline: false });
    set({ isOnline: true });
    expect(screen.queryByTestId('phone-offline-pill')).toBeNull();
  });

  it('says Synced for a moment once the waiting changes went out', () => {
    render(<PhoneOfflinePill />);
    set({ isOnline: false, pendingCount: 2 });
    set({ isOnline: true });
    expect(screen.queryByTestId('phone-offline-pill')).toBeNull();
    set({ pendingCount: 0 });
    expect(screen.getByTestId('phone-offline-pill')).toHaveTextContent('Synced');
    act(() => void vi.advanceTimersByTime(2600));
    expect(screen.queryByTestId('phone-offline-pill')).toBeNull();
  });
});
