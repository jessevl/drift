/**
 * @file useCompletionFlow.test.ts
 * @description Tests the timeline of ticking a task off: fill, hold, fold, then commit; cancelling; committing on unmount; and skipping the frames under reduced motion.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILL_MS, FOLD_MS, HOLD_MS, useCompletionFlow } from './useCompletionFlow';

let reduced = false;
vi.mock('../reducedMotion', () => ({ prefersReducedMotion: () => reduced }));

beforeEach(() => {
  reduced = false;
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

describe('useCompletionFlow', () => {
  it('plays fill, hold and fold, and commits when the row has folded', () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useCompletionFlow(commit));
    act(() => result.current.start());
    expect(result.current.phase).toBe('filling');
    act(() => vi.advanceTimersByTime(FILL_MS));
    expect(result.current.phase).toBe('holding');
    act(() => vi.advanceTimersByTime(HOLD_MS));
    expect(result.current.phase).toBe('folding');
    expect(commit).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(FOLD_MS));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe('idle');
  });

  it('cancels without committing', () => {
    const commit = vi.fn();
    const { result } = renderHook(() => useCompletionFlow(commit));
    act(() => result.current.start());
    act(() => result.current.cancel());
    act(() => vi.advanceTimersByTime(5000));
    expect(commit).not.toHaveBeenCalled();
    expect(result.current.phase).toBe('idle');
  });

  it('commits at once when the row unmounts mid-animation', () => {
    const commit = vi.fn();
    const { result, unmount } = renderHook(() => useCompletionFlow(commit));
    act(() => result.current.start());
    unmount();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('skips the frames under reduced motion', () => {
    reduced = true;
    const commit = vi.fn();
    const { result } = renderHook(() => useCompletionFlow(commit));
    act(() => result.current.start());
    expect(commit).toHaveBeenCalledTimes(1);
    expect(result.current.phase).toBe('idle');
  });
});
