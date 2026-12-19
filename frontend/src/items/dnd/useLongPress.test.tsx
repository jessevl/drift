/**
 * @file useLongPress.test.tsx
 * @description Tests Frameer's touch long press as the phone rows and item menus use it: it fires after 500 ms, a move past 10 px or an early lift cancels it, an empty touch list is ignored, and `consumeLongPress` reports the press once so the click after the lift can be dropped.
 * Used by: Vitest.
 */
import { act, renderHook } from '@testing-library/react';
import type { TouchEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLongPress } from '@frameer/hooks/useLongPress';

const touch = (x: number, y: number) => ({ touches: [{ clientX: x, clientY: y }], target: document.body, preventDefault: () => undefined, stopPropagation: () => undefined }) as unknown as TouchEvent;
const noTouches = { touches: [] } as unknown as TouchEvent;

describe('useLongPress', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('fires after 500 ms and reports the press once', () => {
    const onLongPress = vi.fn();
    const { result } = renderHook(() => useLongPress({ onLongPress }));
    act(() => result.current.longPressHandlers.onTouchStart(touch(10, 10)));
    act(() => void vi.advanceTimersByTime(499));
    expect(onLongPress).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1));
    expect(onLongPress).toHaveBeenCalledTimes(1);
    act(() => result.current.longPressHandlers.onTouchEnd(touch(10, 10)));
    expect(result.current.consumeLongPress()).toBe(true);
    expect(result.current.consumeLongPress()).toBe(false);
  });

  it('is cancelled by a move past 10 px or an early lift', () => {
    const onLongPress = vi.fn();
    const { result } = renderHook(() => useLongPress({ onLongPress }));
    act(() => result.current.longPressHandlers.onTouchStart(touch(10, 10)));
    act(() => result.current.longPressHandlers.onTouchMove(touch(10, 25)));
    act(() => void vi.advanceTimersByTime(600));
    expect(onLongPress).not.toHaveBeenCalled();
    act(() => result.current.longPressHandlers.onTouchStart(touch(10, 10)));
    act(() => result.current.longPressHandlers.onTouchEnd(touch(10, 10)));
    act(() => void vi.advanceTimersByTime(600));
    expect(onLongPress).not.toHaveBeenCalled();
    expect(result.current.consumeLongPress()).toBe(false);
  });

  it('ignores a touch event without touches', () => {
    const onLongPress = vi.fn();
    const { result } = renderHook(() => useLongPress({ onLongPress }));
    act(() => result.current.longPressHandlers.onTouchStart(noTouches));
    act(() => void vi.advanceTimersByTime(600));
    expect(onLongPress).not.toHaveBeenCalled();
  });
});
