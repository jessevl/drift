/**
 * @file useTouchSelect.test.tsx
 * @description A long press on a photo selects it, a finger swept over other photos adds them, a short touch selects nothing, and the click after a long press is swallowed.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useSelectionStore } from '@/stores/selectionStore';
import { useTouchSelect } from './useTouchSelect';

const a = makeItem({ id: 'a', name: 'a.jpg' });

function Tile() {
  const handlers = useTouchSelect(a, () => [a]);
  return (
    <div>
      <div data-testid="a" data-photo-id="a" {...handlers} />
      <div data-testid="b" data-photo-id="b" />
    </div>
  );
}

describe('useTouchSelect', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSelectionStore.getState().clearSelection();
  });
  afterEach(() => vi.useRealTimers());

  it('a long press selects the photo and a sweep adds the one under the finger', () => {
    render(<Tile />);
    fireEvent.touchStart(screen.getByTestId('a'), { touches: [{ clientX: 10, clientY: 10 }] });
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(useSelectionStore.getState().isSelected({ type: 'file', id: 'a' })).toBe(true);
    document.elementFromPoint = () => screen.getByTestId('b');
    fireEvent.touchMove(document, { touches: [{ clientX: 120, clientY: 10 }], cancelable: true });
    expect(useSelectionStore.getState().isSelected({ type: 'file', id: 'b' })).toBe(true);
    fireEvent.touchEnd(document);
    // The click that follows the lift does not open the photo.
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    screen.getByTestId('a').dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
  });

  it('a short touch selects nothing', () => {
    render(<Tile />);
    fireEvent.touchStart(screen.getByTestId('a'), { touches: [{ clientX: 10, clientY: 10 }] });
    act(() => {
      vi.advanceTimersByTime(150);
    });
    fireEvent.touchEnd(screen.getByTestId('a'));
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(useSelectionStore.getState().getSelected()).toHaveLength(0);
  });
});
