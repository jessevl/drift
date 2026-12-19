/**
 * @file useSwipeReveal.test.tsx
 * @description Tests the swipe-to-reveal hook: a left swipe past the threshold leaves the tray open, a short one springs back, a vertical move never becomes a swipe, opening one row closes another, and the pure drag math.
 * Used by: Vitest.
 */
import { act, renderHook } from '@testing-library/react';
import type { TouchEvent } from 'react';
import { describe, expect, it } from 'vitest';
import { dragOffset, settlesOpen, TRAY_WIDTH, useSwipeReveal } from './useSwipeReveal';

const touch = (x: number, y: number) => ({ touches: [{ clientX: x, clientY: y }] }) as unknown as TouchEvent;

function swipe(result: { current: ReturnType<typeof useSwipeReveal> }, from: [number, number], to: [number, number]) {
  act(() => result.current.handlers.onTouchStart(touch(...from)));
  act(() => result.current.handlers.onTouchMove(touch(...to)));
  act(() => result.current.handlers.onTouchEnd());
}

describe('useSwipeReveal', () => {
  it('stays open after a swipe left past the threshold and closes on request', () => {
    const { result } = renderHook(() => useSwipeReveal('a'));
    swipe(result, [300, 10], [200, 12]);
    expect(result.current.open).toBe(true);
    expect(result.current.contentStyle.transform).toBe(`translateX(${-TRAY_WIDTH}px)`);
    expect(result.current.wasSwipe()).toBe(true);
    act(() => result.current.close());
    expect(result.current.open).toBe(false);
  });

  it('reveals the tray only while open or dragged, never after a press that does not move (a long press)', () => {
    const { result } = renderHook(() => useSwipeReveal('hold'));
    expect(result.current.revealing).toBe(false);
    act(() => result.current.handlers.onTouchStart(touch(300, 10)));
    act(() => result.current.handlers.onTouchEnd());
    expect(result.current.revealing).toBe(false);
    act(() => result.current.handlers.onTouchStart(touch(300, 10)));
    act(() => result.current.handlers.onTouchMove(touch(260, 10)));
    expect(result.current.revealing).toBe(true);
    act(() => result.current.handlers.onTouchEnd());
    expect(result.current.revealing).toBe(false);
  });

  it('springs back after a short swipe', () => {
    const { result } = renderHook(() => useSwipeReveal('b'));
    swipe(result, [300, 10], [270, 10]);
    expect(result.current.open).toBe(false);
    expect(result.current.contentStyle.transform).toBe('translateX(0px)');
  });

  it('never treats a vertical move as a swipe', () => {
    const { result } = renderHook(() => useSwipeReveal('c'));
    swipe(result, [300, 10], [296, 80]);
    expect(result.current.open).toBe(false);
    expect(result.current.wasSwipe()).toBe(false);
  });

  it('closes another row when this one starts to move', () => {
    const first = renderHook(() => useSwipeReveal('d'));
    swipe(first.result, [300, 10], [200, 10]);
    expect(first.result.current.open).toBe(true);
    const second = renderHook(() => useSwipeReveal('e'));
    swipe(second.result, [300, 10], [200, 10]);
    expect(second.result.current.open).toBe(true);
    expect(first.result.current.open).toBe(false);
  });

  it('does nothing while disabled', () => {
    const { result } = renderHook(() => useSwipeReveal('f', false));
    swipe(result, [300, 10], [100, 10]);
    expect(result.current.open).toBe(false);
  });
});

describe('drag math', () => {
  it('clamps to the tray with a little overshoot and never moves right of closed', () => {
    expect(dragOffset(0, 40)).toBe(0);
    expect(dragOffset(0, -100)).toBe(-100);
    expect(dragOffset(0, -1000)).toBe(-(TRAY_WIDTH + 24));
  });

  it('settles open past a third, and closes an open tray dragged back far enough', () => {
    expect(settlesOpen(-70, false)).toBe(true);
    expect(settlesOpen(-40, false)).toBe(false);
    expect(settlesOpen(-150, true)).toBe(true);
    expect(settlesOpen(-100, true)).toBe(false);
  });
});
