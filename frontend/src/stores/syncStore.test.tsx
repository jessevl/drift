/**
 * @file syncStore.test.tsx
 * @description Tests the sync store (state follows engine events and the loads that bring in the server's changes, errors are capped and dismissable, triggerSync guards) and the SyncHint text.
 * Used by: Vitest.
 */
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncEvent } from '@/sync/engine';

const listeners = new Set<(event: SyncEvent) => void>();
const loadListeners = new Set<(running: number) => void>();
const engine = {
  init: vi.fn(async () => undefined),
  subscribe: vi.fn((listener: (event: SyncEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }),
  onServerLoads: vi.fn((listener: (running: number) => void) => {
    loadListeners.add(listener);
    return () => loadListeners.delete(listener);
  }),
  stopRealtime: vi.fn(),
  destroy: vi.fn(),
  forceSync: vi.fn(async () => undefined),
};
const pending = { operations: 0, uploads: 0 };

vi.mock('@/sync/engine', () => ({ syncEngine: engine }));
vi.mock('@/sync/offlineDb', () => ({ getPendingCount: async () => pending.operations }));
vi.mock('@/sync/uploadQueue', () => ({ getPendingUploadCount: async () => pending.uploads }));

const { computeSyncDisplayState, useSyncStore } = await import('./syncStore');
const { SyncHint } = await import('@/sync/SyncHint');
const { syncHintText } = await import('@/sync/syncHintText');

const emit = (event: SyncEvent) => act(() => listeners.forEach((l) => l(event)));
const serverLoads = (running: number) => act(() => loadListeners.forEach((l) => l(running)));

beforeEach(async () => {
  useSyncStore.getState().shutdown();
  useSyncStore.setState({ isOnline: true, isSyncing: false, pendingCount: 0, errors: [], lastSyncAt: null, isInitialized: false });
  listeners.clear();
  loadListeners.clear();
  vi.clearAllMocks();
  pending.operations = 0;
  pending.uploads = 0;
});

describe('syncStore', () => {
  it('starts the engine once and counts queued operations and queued assets as pending', async () => {
    pending.operations = 2;
    pending.uploads = 1;
    await useSyncStore.getState().initialize();
    await useSyncStore.getState().initialize();
    expect(engine.init).toHaveBeenCalledTimes(1);
    expect(listeners.size).toBe(1);
    expect(useSyncStore.getState().pendingCount).toBe(3);
  });

  it('follows the engine: online, offline, syncing, complete', async () => {
    await useSyncStore.getState().initialize();
    emit({ type: 'offline' });
    expect(useSyncStore.getState().isOnline).toBe(false);
    emit({ type: 'online' });
    expect(useSyncStore.getState().isOnline).toBe(true);

    emit({ type: 'sync-start' });
    expect(useSyncStore.getState().isSyncing).toBe(true);
    pending.operations = 0;
    emit({ type: 'sync-complete', data: { pendingCount: 0 } });
    expect(useSyncStore.getState()).toMatchObject({ isSyncing: false, pendingCount: 0 });
    expect(useSyncStore.getState().lastSyncAt).not.toBeNull();
  });

  it('says syncing while a load brings in the server changes, also when a queue run ends meanwhile', async () => {
    await useSyncStore.getState().initialize();
    serverLoads(1);
    expect(useSyncStore.getState().isSyncing).toBe(true);
    emit({ type: 'sync-start' });
    emit({ type: 'sync-complete', data: { pendingCount: 0 } });
    expect(useSyncStore.getState().isSyncing).toBe(true);
    expect(computeSyncDisplayState(useSyncStore.getState())).toBe('syncing');
    serverLoads(0);
    expect(useSyncStore.getState().isSyncing).toBe(false);
  });

  it('keeps the pending count for the -1 sent on realtime messages', async () => {
    await useSyncStore.getState().initialize();
    useSyncStore.setState({ pendingCount: 4 });
    emit({ type: 'sync-complete', data: { pendingCount: -1 } });
    expect(useSyncStore.getState().pendingCount).toBe(4);
  });

  it('recounts when a local change is queued', async () => {
    await useSyncStore.getState().initialize();
    pending.operations = 5;
    emit({ type: 'pending-change' });
    await vi.waitFor(() => expect(useSyncStore.getState().pendingCount).toBe(5));
  });

  it('keeps the latest ten errors, newest first, and lets them be dismissed', async () => {
    await useSyncStore.getState().initialize();
    for (let i = 0; i < 12; i++) emit({ type: 'sync-error', data: { message: `error ${i}` } });
    const { errors } = useSyncStore.getState();
    expect(errors).toHaveLength(10);
    expect(errors[0]?.message).toBe('error 11');

    act(() => useSyncStore.getState().dismissError(errors[0]?.id ?? ''));
    expect(useSyncStore.getState().errors[0]?.message).toBe('error 10');
    act(() => useSyncStore.getState().clearErrors());
    expect(useSyncStore.getState().errors).toEqual([]);
  });

  it('clears the retried failure when the next operation goes through, and keeps a refusal of another record', async () => {
    await useSyncStore.getState().initialize();
    emit({ type: 'sync-error', data: { message: 'refused', recordId: 'b' } });
    emit({ type: 'sync-error', data: { message: 'Network error', recordId: 'a', transient: true } });
    expect(computeSyncDisplayState({ ...useSyncStore.getState() })).toBe('error');
    emit({ type: 'op-synced', data: { recordId: 'a' } });
    expect(useSyncStore.getState().errors.map((e) => e.message)).toEqual(['refused']);
    emit({ type: 'sync-error', data: { message: 'Server hiccup', recordId: 'c', transient: true } });
    emit({ type: 'op-synced', data: { recordId: 'd' } });
    expect(useSyncStore.getState().errors.map((e) => e.message)).toEqual(['refused']);
  });

  it('triggerSync replays the queue, but not while offline or already syncing', async () => {
    await useSyncStore.getState().initialize();
    useSyncStore.setState({ isOnline: false });
    await useSyncStore.getState().triggerSync();
    useSyncStore.setState({ isOnline: true, isSyncing: true });
    await useSyncStore.getState().triggerSync();
    expect(engine.forceSync).not.toHaveBeenCalled();

    useSyncStore.setState({ isSyncing: false });
    await useSyncStore.getState().triggerSync();
    expect(engine.forceSync).toHaveBeenCalledTimes(1);
  });

  it('records the error when a forced sync fails', async () => {
    await useSyncStore.getState().initialize();
    engine.forceSync.mockRejectedValueOnce(new Error('nope'));
    await useSyncStore.getState().triggerSync();
    expect(useSyncStore.getState().errors[0]?.message).toContain('nope');
  });

  it('shutdown stops the engine and the subscription', async () => {
    await useSyncStore.getState().initialize();
    useSyncStore.getState().shutdown();
    expect(engine.destroy).toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    expect(useSyncStore.getState().isInitialized).toBe(false);
  });
});

describe('computeSyncDisplayState', () => {
  const base = { isOnline: true, errors: [], isSyncing: false, pendingCount: 0 };
  it('ranks offline over errors over syncing over pending over synced', () => {
    const error = { id: '1', message: 'x', timestamp: 0 };
    expect(computeSyncDisplayState({ ...base, isOnline: false, errors: [error], isSyncing: true, pendingCount: 3 })).toBe('offline');
    expect(computeSyncDisplayState({ ...base, errors: [error], isSyncing: true, pendingCount: 3 })).toBe('error');
    expect(computeSyncDisplayState({ ...base, isSyncing: true, pendingCount: 3 })).toBe('syncing');
    expect(computeSyncDisplayState({ ...base, pendingCount: 3 })).toBe('pending');
    expect(computeSyncDisplayState(base)).toBe('synced');
  });
});

describe('SyncHint', () => {
  it('words each state', () => {
    expect(syncHintText('synced', 0)).toBe('Synced');
    expect(syncHintText('syncing', 2)).toBe('Syncing');
    expect(syncHintText('pending', 1)).toBe('1 change waiting');
    expect(syncHintText('pending', 2)).toBe('2 changes waiting');
    expect(syncHintText('offline', 0)).toBe('Offline');
    expect(syncHintText('offline', 1)).toBe('Offline · 1 change waiting');
    expect(syncHintText('offline', 3)).toBe('Offline · 3 changes waiting');
    expect(syncHintText('error', 1)).toBe('Sync problem');
  });

  it('shows the store state as a polite status', () => {
    useSyncStore.setState({ isOnline: false, pendingCount: 2 });
    render(<SyncHint />);
    expect(screen.getByRole('status')).toHaveTextContent('Offline · 2 changes waiting');
    expect(screen.getByRole('status')).toHaveAttribute('data-sync-state', 'offline');

    act(() => useSyncStore.setState({ isOnline: true, pendingCount: 0 }));
    expect(screen.getByRole('status')).toHaveTextContent('Synced');
  });
});
