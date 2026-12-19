/**
 * @file useSwipeNav.test.tsx
 * @description Quick Look's touch swipes: a long drag left steps forward, right steps back, a short one springs back, none steps past an end or while disabled, and a drag down closes.
 */
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useSwipeNav } from './useSwipeNav';

function Harness(props: { enabled?: boolean; canPrev?: boolean; canNext?: boolean; onStep: (d: 1 | -1) => void; onClose: () => void }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  useSwipeNav({ element: el, enabled: props.enabled ?? true, canPrev: props.canPrev ?? true, canNext: props.canNext ?? true, onStep: props.onStep, onClose: props.onClose, reducedMotion: true });
  return (
    <div ref={setEl} data-testid="body" style={{ width: 300 }}>
      <span data-testid="picture">photo</span>
    </div>
  );
}

function drag(from: [number, number], to: [number, number], pointerType = 'touch') {
  const picture = screen.getByTestId('picture');
  fireEvent.pointerDown(picture, { pointerId: 1, pointerType, isPrimary: true, clientX: from[0], clientY: from[1], timeStamp: 0 });
  fireEvent.pointerMove(picture, { pointerId: 1, pointerType, clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2 });
  fireEvent.pointerMove(picture, { pointerId: 1, pointerType, clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(picture, { pointerId: 1, pointerType, clientX: to[0], clientY: to[1] });
}

describe('useSwipeNav', () => {
  it('a long drag left goes to the next item and right to the previous', () => {
    const onStep = vi.fn();
    render(<Harness onStep={onStep} onClose={vi.fn()} />);
    drag([250, 200], [60, 200]);
    expect(onStep).toHaveBeenLastCalledWith(1);
    drag([60, 200], [250, 200]);
    expect(onStep).toHaveBeenLastCalledWith(-1);
  });

  it('a short drag, a mouse drag, a disabled hook and the ends do not step', () => {
    const onStep = vi.fn();
    const { rerender } = render(<Harness onStep={onStep} onClose={vi.fn()} />);
    drag([200, 200], [180, 200]);
    drag([250, 200], [20, 200], 'mouse');
    rerender(<Harness enabled={false} onStep={onStep} onClose={vi.fn()} />);
    drag([250, 200], [20, 200]);
    rerender(<Harness canNext={false} onStep={onStep} onClose={vi.fn()} />);
    drag([250, 200], [20, 200]);
    expect(onStep).not.toHaveBeenCalled();
  });

  it('a drag down closes', () => {
    const onClose = vi.fn();
    render(<Harness onStep={vi.fn()} onClose={onClose} />);
    drag([150, 100], [150, 320]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
