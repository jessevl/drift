import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSpringTimer } from './useSpringTimer';

afterEach(() => vi.useRealTimers());

describe('useSpringTimer', () => {
  it('fires once after the delay and reports armed meanwhile', () => {
    vi.useFakeTimers();
    const onFire = vi.fn();
    const { result } = renderHook(() => useSpringTimer(600, onFire));
    act(() => result.current.arm());
    expect(result.current.armed).toBe(true);
    act(() => vi.advanceTimersByTime(599));
    expect(onFire).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onFire).toHaveBeenCalledTimes(1);
    expect(result.current.armed).toBe(false);
  });

  it('does not restart when armed again while running', () => {
    vi.useFakeTimers();
    const onFire = vi.fn();
    const { result } = renderHook(() => useSpringTimer(600, onFire));
    act(() => result.current.arm());
    act(() => vi.advanceTimersByTime(400));
    act(() => result.current.arm());
    act(() => vi.advanceTimersByTime(200));
    expect(onFire).toHaveBeenCalledTimes(1);
  });

  it('cancel stops it', () => {
    vi.useFakeTimers();
    const onFire = vi.fn();
    const { result } = renderHook(() => useSpringTimer(600, onFire));
    act(() => result.current.arm());
    act(() => result.current.cancel());
    act(() => vi.advanceTimersByTime(2000));
    expect(onFire).not.toHaveBeenCalled();
    expect(result.current.armed).toBe(false);
  });

  it('never arms without a callback, and clears on unmount', () => {
    vi.useFakeTimers();
    const none = renderHook(() => useSpringTimer(600, undefined));
    act(() => none.result.current.arm());
    expect(none.result.current.armed).toBe(false);
    const onFire = vi.fn();
    const { result, unmount } = renderHook(() => useSpringTimer(600, onFire));
    act(() => result.current.arm());
    unmount();
    act(() => vi.advanceTimersByTime(2000));
    expect(onFire).not.toHaveBeenCalled();
  });
});
