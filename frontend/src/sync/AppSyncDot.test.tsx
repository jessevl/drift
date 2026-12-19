/**
 * @file AppSyncDot.test.tsx
 * @description Tests the sync dot: its state and label follow the sync store, in the status line's words; online, the words say changes are waiting only once one has waited about a second, and say "Synced" afterwards only if they said so.
 */
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSyncStore } from '@/stores/syncStore';
import { AppSyncDot } from './AppSyncDot';

beforeEach(() => {
  vi.useFakeTimers();
  useSyncStore.setState({ isOnline: true, isSyncing: false, pendingCount: 0, errors: [] });
});
afterEach(() => vi.useRealTimers());

const set = (state: { isOnline?: boolean; pendingCount?: number; isSyncing?: boolean }) => act(() => useSyncStore.setState(state));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const said = () => screen.getByRole('status').textContent;

describe('AppSyncDot', () => {
  it('says Synced when everything is saved', () => {
    render(<AppSyncDot />);
    const dot = screen.getByRole('img', { name: 'Synced' });
    expect(dot).toHaveAttribute('data-state', 'synced');
    expect(dot).toHaveAttribute('title', 'Synced');
  });

  it('is waiting, with the count, while changes wait to go up', () => {
    useSyncStore.setState({ pendingCount: 3 });
    render(<AppSyncDot />);
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('data-state', 'waiting');
    wait(1000);
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', '3 changes waiting');
  });

  it('online, keeps its words at Synced while a change goes out within a second: nothing flashes, nothing is read out', () => {
    render(<AppSyncDot />);
    set({ pendingCount: 1 });
    // The dot itself follows the store at once (the e2e helpers wait on it); only the words wait.
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('data-state', 'waiting');
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', 'Synced');
    wait(500);
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', 'Synced');
    set({ pendingCount: 0 });
    wait(3000);
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', 'Synced');
    expect(said()).toBe('');
  });

  it('online, says changes are waiting once one has waited a second, then Synced when they went out', () => {
    render(<AppSyncDot />);
    set({ pendingCount: 1 });
    wait(900);
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', 'Synced');
    set({ pendingCount: 2 });
    wait(100);
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', '2 changes waiting');
    expect(said()).toBe('2 changes waiting');
    set({ pendingCount: 0 });
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', 'Synced');
    expect(said()).toBe('Synced');
    // A new change starts its own second.
    set({ pendingCount: 1 });
    wait(500);
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', 'Synced');
  });

  it('offline, counts the changes waiting at once, and keeps counting them right after reconnecting', () => {
    render(<AppSyncDot />);
    set({ isOnline: false, pendingCount: 1 });
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', 'Offline · 1 change waiting');
    set({ isOnline: true });
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', '1 change waiting');
    set({ pendingCount: 0 });
    expect(said()).toBe('Synced');
  });

  it('is syncing while a sync runs, offline without a network', () => {
    useSyncStore.setState({ isSyncing: true });
    const { rerender } = render(<AppSyncDot />);
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('data-state', 'syncing');
    useSyncStore.setState({ isSyncing: false, isOnline: false, pendingCount: 2 });
    rerender(<AppSyncDot />);
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('data-state', 'offline');
    expect(screen.getByTestId('sync-dot')).toHaveAttribute('aria-label', 'Offline · 2 changes waiting');
  });
});
