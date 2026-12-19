/**
 * @file syncSettled.test.ts
 * @description syncSettled waits for the sync queue to empty: at once when nothing is pending, when the pending count reaches 0, or after the longest wait.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSyncStore } from '@/stores/syncStore';
import { syncSettled } from './syncSettled';

afterEach(() => {
  vi.useRealTimers();
  useSyncStore.setState({ pendingCount: 0 });
});

describe('syncSettled', () => {
  it('resolves at once with nothing pending', async () => {
    vi.spyOn(useSyncStore.getState(), 'updatePendingCount').mockResolvedValue(undefined);
    useSyncStore.setState({ pendingCount: 0 });
    await expect(syncSettled()).resolves.toBeUndefined();
  });

  it('waits until the queue is empty', async () => {
    vi.spyOn(useSyncStore.getState(), 'updatePendingCount').mockResolvedValue(undefined);
    useSyncStore.setState({ pendingCount: 2 });
    let done = false;
    const waiting = syncSettled().then(() => (done = true));
    await Promise.resolve();
    expect(done).toBe(false);
    useSyncStore.setState({ pendingCount: 0 });
    await waiting;
    expect(done).toBe(true);
  });

  it('gives up after the longest wait (offline never settles)', async () => {
    vi.useFakeTimers();
    vi.spyOn(useSyncStore.getState(), 'updatePendingCount').mockResolvedValue(undefined);
    useSyncStore.setState({ pendingCount: 3 });
    const waiting = syncSettled(500);
    await vi.advanceTimersByTimeAsync(501);
    await expect(waiting).resolves.toBeUndefined();
  });
});
