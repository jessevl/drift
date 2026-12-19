/**
 * @file useStoryPlayer.test.ts
 * @description The story clock with fake timers: advancing every four seconds, pausing on a hold or Space and resuming with the time that was left, stopping on the last photo, stepping by hand, and doing nothing by itself with reduced motion.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStoryPlayer } from "./useStoryPlayer";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const play = (count: number, reducedMotion = false) =>
  renderHook(() => useStoryPlayer({ count, reducedMotion }));

describe("useStoryPlayer", () => {
  it("advances every four seconds and stops on the last photo", () => {
    const { result } = play(3);
    expect(result.current.index).toBe(0);
    act(() => void vi.advanceTimersByTime(3999));
    expect(result.current.index).toBe(0);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current.index).toBe(1);
    act(() => void vi.advanceTimersByTime(4000));
    expect(result.current.index).toBe(2);
    act(() => void vi.advanceTimersByTime(20_000));
    expect(result.current.index).toBe(2);
    expect(result.current.paused).toBe(true);
  });

  it("pauses while held and resumes with the time that was left", () => {
    const { result } = play(5);
    act(() => void vi.advanceTimersByTime(3000));
    act(() => result.current.setHolding(true));
    expect(result.current.paused).toBe(true);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(result.current.index).toBe(0);
    act(() => result.current.setHolding(false));
    act(() => void vi.advanceTimersByTime(999));
    expect(result.current.index).toBe(0);
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current.index).toBe(1);
  });

  it("toggles with Space and keeps hold and toggle apart", () => {
    const { result } = play(5);
    act(() => result.current.toggle());
    expect(result.current.toggled).toBe(true);
    act(() => result.current.setHolding(true));
    act(() => result.current.setHolding(false));
    act(() => void vi.advanceTimersByTime(30_000));
    expect(result.current.index).toBe(0);
    act(() => result.current.toggle());
    act(() => void vi.advanceTimersByTime(4000));
    expect(result.current.index).toBe(1);
  });

  it("steps by hand within the story and gives each new photo its full time", () => {
    const { result } = play(4);
    act(() => void vi.advanceTimersByTime(3500));
    act(() => result.current.next());
    expect(result.current.index).toBe(1);
    act(() => void vi.advanceTimersByTime(3999));
    expect(result.current.index).toBe(1);
    act(() => result.current.previous());
    act(() => result.current.previous());
    expect(result.current.index).toBe(0);
    act(() => result.current.goTo(99));
    expect(result.current.index).toBe(3);
  });

  it("does not advance by itself with reduced motion, but still steps by hand", () => {
    const { result } = play(3, true);
    expect(result.current.paused).toBe(true);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(result.current.index).toBe(0);
    act(() => result.current.next());
    expect(result.current.index).toBe(1);
  });

  it("waits while there are no photos", () => {
    const { result, rerender } = renderHook(
      ({ count }) => useStoryPlayer({ count, reducedMotion: false }),
      { initialProps: { count: 0 } },
    );
    act(() => void vi.advanceTimersByTime(10_000));
    expect(result.current.index).toBe(0);
    rerender({ count: 3 });
    act(() => void vi.advanceTimersByTime(4000));
    expect(result.current.index).toBe(1);
  });
});
