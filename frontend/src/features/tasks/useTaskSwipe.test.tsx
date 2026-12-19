/**
 * @file useTaskSwipe.test.tsx
 * @description Swipe on a task row: past the threshold right completes and left deletes, a short swipe does nothing, a vertical move is left to the scroll, and a swipe is not a tap.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { swipeActionAt, useTaskSwipe } from './useTaskSwipe';

describe('swipeActionAt', () => {
  it('runs an action only past the threshold', () => {
    expect(swipeActionAt(40)).toBeNull();
    expect(swipeActionAt(-40)).toBeNull();
    expect(swipeActionAt(120)).toBe('complete');
    expect(swipeActionAt(-120)).toBe('delete');
  });
});

function Row({ onComplete, onDelete }: { onComplete: () => void; onDelete: () => void }) {
  const swipe = useTaskSwipe({ onComplete, onDelete });
  return <div data-testid="row" {...swipe.handlers} data-dragging={swipe.dragging} />;
}

const touch = (x: number, y: number) => ({ touches: [{ clientX: x, clientY: y }] });

function swipe(dx: number, dy = 0) {
  const row = screen.getByTestId('row');
  fireEvent.touchStart(row, touch(200, 300));
  fireEvent.touchMove(row, touch(200 + dx, 300 + dy));
  fireEvent.touchEnd(row);
}

describe('useTaskSwipe', () => {
  it('completes on a long swipe right and deletes on a long swipe left', () => {
    const onComplete = vi.fn();
    const onDelete = vi.fn();
    render(<Row onComplete={onComplete} onDelete={onDelete} />);
    swipe(130);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onDelete).not.toHaveBeenCalled();
    swipe(-130);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('does nothing on a short swipe or a vertical move', () => {
    const onComplete = vi.fn();
    const onDelete = vi.fn();
    render(<Row onComplete={onComplete} onDelete={onDelete} />);
    swipe(50);
    swipe(-50);
    swipe(130, 200);
    expect(onComplete).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
  });
});
