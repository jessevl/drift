/**
 * @file Stepper.test.tsx
 * @description The stepper: labelled minus and plus buttons; the keyboard's click is one step and one undo step; a press is a transient step committed on release; held, it repeats; at an end its button is disabled; the value can be typed.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Stepper } from './Stepper';

function setup(value = 100, max = 255) {
  const onValue = vi.fn<(v: number, transient: boolean) => void>();
  const onCommit = vi.fn();
  render(<Stepper label="Output" value={value} min={0} max={max} onValue={onValue} onCommit={onCommit} />);
  return { onValue, onCommit, plus: screen.getByRole('button', { name: 'Increase Output' }), minus: screen.getByRole('button', { name: 'Decrease Output' }) };
}

afterEach(() => vi.useRealTimers());

describe('Stepper', () => {
  it('steps once for a keyboard click', () => {
    const { plus, minus, onValue } = setup();
    fireEvent.click(plus, { detail: 0 });
    fireEvent.click(minus, { detail: 0 });
    expect(onValue.mock.calls).toEqual([
      [101, false],
      [100, false],
    ]);
  });

  it('makes a press one transient step and commits it on release', () => {
    const { plus, onValue, onCommit } = setup();
    fireEvent.pointerDown(plus, { pointerType: 'mouse', button: 0 });
    fireEvent.pointerUp(plus);
    fireEvent.click(plus, { detail: 1 });
    expect(onValue.mock.calls).toEqual([[101, true]]);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('repeats while held', () => {
    vi.useFakeTimers();
    const { minus, onValue, onCommit } = setup(50);
    fireEvent.pointerDown(minus, { pointerType: 'touch' });
    act(() => {
      vi.advanceTimersByTime(380 + 55 * 2 + 10);
    });
    fireEvent.pointerUp(minus);
    expect(onValue.mock.calls.map((c) => c[0])).toEqual([49, 48, 47, 46]);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('disables the button at an end and takes a typed value', () => {
    const { plus, onValue } = setup(255);
    expect(plus).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Output: 255/ }));
    const field = screen.getByRole('textbox', { name: 'Output value' });
    fireEvent.change(field, { target: { value: '300' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onValue).toHaveBeenLastCalledWith(255, false);
  });
});
