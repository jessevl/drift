/**
 * @file useUpcomingDay.test.tsx
 * @description Tests that Upcoming scrolls to the first task due on or after a chosen day, that a `?day` in the URL is scrolled to once, and that the selected day is the one asked for.
 * Used by: Vitest.
 */
import { act, render } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useUpcomingDay } from './useUpcomingDay';

let api: ReturnType<typeof useUpcomingDay> | null = null;

function Harness({ enabled = true, urlDay }: { enabled?: boolean; urlDay?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const result = useUpcomingDay(enabled, urlDay, ref, 3);
  useEffect(() => {
    api = result;
  });
  return (
    <div ref={ref}>
      {['2026-10-16', '2026-10-18'].map((due) => (
        <div key={due} data-due={due} data-testid={`row-${due}`} />
      ))}
      <section data-day-section="2026-10-19" data-testid="day-2026-10-19" />
      <div data-due="2026-10-20" data-testid="row-2026-10-20" />
    </div>
  );
}

function spyOnScroll(): ReturnType<typeof vi.fn> {
  const spy = vi.fn();
  Element.prototype.scrollIntoView = spy;
  return spy;
}

describe('useUpcomingDay', () => {
  it('scrolls to the first task due on or after the day, and selects the day', () => {
    const spy = spyOnScroll();
    const { getByTestId } = render(<Harness />);
    act(() => {
      expect(api?.scrollToDay('2026-10-17')).toBe(true);
    });
    expect(spy.mock.contexts.at(-1)).toBe(getByTestId('row-2026-10-18'));
    expect(api?.followed).toBe('2026-10-17');
  });

  it('scrolls to an empty day section too', () => {
    const spy = spyOnScroll();
    const { getByTestId } = render(<Harness />);
    act(() => {
      expect(api?.scrollToDay('2026-10-19')).toBe(true);
    });
    expect(spy.mock.contexts.at(-1)).toBe(getByTestId('day-2026-10-19'));
  });

  it('does nothing after the last task', () => {
    const spy = spyOnScroll();
    render(<Harness />);
    act(() => {
      expect(api?.scrollToDay('2026-10-25')).toBe(false);
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it('scrolls to the day of the URL once', () => {
    const spy = spyOnScroll();
    const { rerender, getByTestId } = render(<Harness urlDay="2026-10-20" />);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.contexts[0]).toBe(getByTestId('row-2026-10-20'));
    rerender(<Harness urlDay="2026-10-20" />);
    expect(spy).toHaveBeenCalledTimes(1);
    rerender(<Harness urlDay="2026-10-16" />);
    expect(spy).toHaveBeenCalledTimes(2);
    expect(api?.followed).toBe('2026-10-16');
  });

  it('is idle outside Upcoming', () => {
    const spy = spyOnScroll();
    render(<Harness enabled={false} urlDay="2026-10-20" />);
    expect(spy).not.toHaveBeenCalled();
    expect(api?.followed).toBeNull();
  });
});
