/**
 * @file useSmartResults.test.tsx
 * @description The results hook: a draft waits 300 ms after the last change, a stored folder loads at once, a sync event revalidates after 500 ms with the ETag (and a 304 changes nothing), and a new question cancels the old one.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const evaluateSmart = vi.fn();
vi.mock('@/api/smartApi', () => ({ evaluateSmart }));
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

const { useSmartResults } = await import('./useSmartResults');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const page = (titles: string[], nextCursor = '') => ({
  notModified: false,
  etag: `"e-${titles.join('')}"`,
  page: {
    rows: titles.map((title) => ({ kind: 'item', why: '', item: { id: title, name: title } })),
    nextCursor,
    total: titles.length,
    totalCapped: false,
    plan: 'indexed',
    partial: false,
  },
});

beforeEach(() => {
  vi.useFakeTimers();
  evaluateSmart.mockReset();
  useWorkspaceStore.setState({ currentWorkspaceId: 'w1' });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useSmartResults', () => {
  it('loads a stored folder at once', async () => {
    evaluateSmart.mockResolvedValue(page(['a', 'b']));
    const { result } = renderHook(() => useSmartResults({ id: 'sm1' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(evaluateSmart).toHaveBeenCalledTimes(1);
    expect(result.current.rows).toHaveLength(2);
    expect(result.current.total).toBe(2);
  });

  it('waits for typing to pause before asking about a draft', async () => {
    evaluateSmart.mockResolvedValue(page(['a']));
    const { rerender } = renderHook(({ doc }) => useSmartResults({ doc }), { initialProps: { doc: { n: 1 } } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    rerender({ doc: { n: 2 } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(evaluateSmart).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(evaluateSmart).toHaveBeenCalledTimes(1);
    expect(evaluateSmart.mock.calls[0]?.[1]).toEqual({ doc: { n: 2 } });
  });

  it('revalidates 500 ms after an event with the ETag, and keeps the rows on a 304', async () => {
    evaluateSmart.mockResolvedValueOnce(page(['a']));
    const { result } = renderHook(() => useSmartResults({ id: 'sm1' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    evaluateSmart.mockResolvedValueOnce({ notModified: true, etag: '"e-a"' });
    act(() => {
      listener?.({ type: 'items-changed' });
      listener?.({ type: 'items-changed' });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(499);
    });
    expect(evaluateSmart).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2);
    });
    expect(evaluateSmart).toHaveBeenCalledTimes(2);
    expect(evaluateSmart.mock.calls[1]?.[2]).toMatchObject({ etag: '"e-a"' });
    expect(result.current.rows).toHaveLength(1);

    evaluateSmart.mockResolvedValueOnce(page(['a', 'c']));
    act(() => listener?.({ type: 'items-changed' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(result.current.rows.map((r) => r.item.id)).toEqual(['a', 'c']);
  });

  it('revalidates when the window gets focus', async () => {
    evaluateSmart.mockResolvedValue(page(['a']));
    renderHook(() => useSmartResults({ id: 'sm1' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(evaluateSmart).toHaveBeenCalledTimes(2);
  });

  it('appends the next page', async () => {
    evaluateSmart.mockResolvedValueOnce(page(['a'], 'cursor-1'));
    const { result } = renderHook(() => useSmartResults({ id: 'sm1' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.hasMore).toBe(true);
    evaluateSmart.mockResolvedValueOnce(page(['b']));
    await act(async () => {
      result.current.loadMore();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(evaluateSmart.mock.calls[1]?.[2]).toMatchObject({ cursor: 'cursor-1' });
    expect(result.current.rows).toHaveLength(2);
    expect(result.current.hasMore).toBe(false);
  });

  it('keeps the last answer for a folder the server cannot be asked while offline', async () => {
    evaluateSmart.mockResolvedValueOnce(page(['a', 'b']));
    const { result } = renderHook(() => useSmartResults({ id: 'sm-offline' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.offlineAsOf).toBeNull();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    evaluateSmart.mockRejectedValueOnce(new Error('Failed to fetch'));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(result.current.rows).toHaveLength(2);
    expect(result.current.offlineAsOf).toBeInstanceOf(Date);
    expect(result.current.error).toBeNull();
    online.mockRestore();
  });

  it('asks nothing without a question', async () => {
    renderHook(() => useSmartResults(null));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(evaluateSmart).not.toHaveBeenCalled();
  });
});
