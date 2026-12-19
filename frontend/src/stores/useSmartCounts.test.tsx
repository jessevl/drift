/**
 * @file useSmartCounts.test.tsx
 * @description The counts hook: one batched request for all the folders, refreshed 2 s after an event, and not again for a folder set that did not change.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchSmartCounts = vi.fn();
vi.mock('@/api/smartApi', () => ({ fetchSmartCounts }));
let listener: ((event: { type: string }) => void) | null = null;
vi.mock('@/sync/engine', () => ({
  syncEngine: {
    subscribe: (fn: (event: { type: string }) => void) => {
      listener = fn;
      return () => {
        listener = null;
      };
    },
  },
}));

const { useSmartCounts } = await import('./useSmartCounts');
const { useSmartCountsStore } = await import('@/stores/smartCountsStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

beforeEach(() => {
  vi.useFakeTimers();
  fetchSmartCounts.mockReset();
  useSmartCountsStore.getState().reset();
  useWorkspaceStore.setState({ currentWorkspaceId: 'w1' });
});
afterEach(() => vi.useRealTimers());

const entries = Array.from({ length: 12 }, (_, i) => ({ key: `s${i}` }));

describe('useSmartCounts', () => {
  it('asks for every folder in one request and stores the counts', async () => {
    fetchSmartCounts.mockResolvedValue({ notModified: false, etag: '"a"', counts: Object.fromEntries(entries.map((e, i) => [e.key, { total: i, capped: false }])) });
    renderHook(() => useSmartCounts(entries));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchSmartCounts).toHaveBeenCalledTimes(1);
    expect(fetchSmartCounts.mock.calls[0]?.[1]).toHaveLength(12);
    expect(useSmartCountsStore.getState().counts.s3).toEqual({ total: 3, capped: false });
  });

  it('refreshes 2 s after an event, once for a burst', async () => {
    fetchSmartCounts.mockResolvedValue({ notModified: true, etag: '"a"' });
    renderHook(() => useSmartCounts(entries));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => {
      listener?.({ type: 'tasks-changed' });
      listener?.({ type: 'items-changed' });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1900);
    });
    expect(fetchSmartCounts).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(fetchSmartCounts).toHaveBeenCalledTimes(2);
  });

  it('asks again once for a count the server did not finish', async () => {
    fetchSmartCounts.mockResolvedValueOnce({ notModified: false, etag: '"a"', counts: { s0: { total: 1, capped: false }, s1: null } });
    fetchSmartCounts.mockResolvedValueOnce({ notModified: false, etag: '"b"', counts: { s1: { total: 2, capped: false } } });
    renderHook(() => useSmartCounts([{ key: 's0' }, { key: 's1' }]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchSmartCounts).toHaveBeenCalledTimes(2);
    expect(fetchSmartCounts.mock.calls[1]?.[1]).toEqual([{ key: 's1' }]);
    expect(useSmartCountsStore.getState().counts.s1).toEqual({ total: 2, capped: false });
  });
});
