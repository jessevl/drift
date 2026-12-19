/**
 * @file ScrubDial.test.tsx
 * @description The scrub dial: one labelled slider described by its hint; the keyboard nudges, pages and resets; double-click resets; a drag to the right raises the value, sends transient changes and one commit, clicks into the detent at rest and is ten times finer with Shift; a sideways scroll turns it and settles into one step; the value can be typed.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIGHT, WHITE_BALANCE, type SliderDef } from '../tools';
import { ScrubDial } from './ScrubDial';

const temp = WHITE_BALANCE[0];
const exposure = LIGHT[0];
if (!temp || !exposure) throw new Error('no sliders');

function setup(value = 0, def: SliderDef = temp as SliderDef) {
  const onValue = vi.fn<(v: number, transient: boolean) => void>();
  const onCommit = vi.fn();
  const view = render(<ScrubDial def={def} value={value} onValue={onValue} onCommit={onCommit} />);
  return { onValue, onCommit, dial: screen.getByRole('slider', { name: def.label }), view };
}

afterEach(() => vi.useRealTimers());

describe('ScrubDial', () => {
  it('is one labelled slider with its value and hint', () => {
    const { dial } = setup(-12);
    expect(dial).toHaveAttribute('aria-valuenow', '-12');
    expect(dial).toHaveAttribute('aria-valuetext', '−12');
    expect(dial).toHaveAccessibleDescription('Cooler and bluer, or warmer and yellower');
  });

  it('nudges with the arrows, pages with PageUp and resets with Home', () => {
    const { dial, onValue } = setup(10);
    fireEvent.keyDown(dial, { key: 'ArrowRight' });
    fireEvent.keyDown(dial, { key: 'ArrowLeft', shiftKey: true });
    fireEvent.keyDown(dial, { key: 'PageUp' });
    fireEvent.keyDown(dial, { key: 'Home' });
    expect(onValue.mock.calls).toEqual([
      [11, false],
      [0, false],
      [30, false],
      [0, false],
    ]);
  });

  it('resets on double-click', () => {
    const { dial, onValue } = setup(40);
    fireEvent.doubleClick(dial);
    expect(onValue).toHaveBeenLastCalledWith(0, false);
  });

  it('raises the value when dragged to the right, as one gesture', () => {
    const { dial, onValue, onCommit } = setup(0);
    // 280 px wide by default in jsdom: the 200-unit range is 672 px long, 3.36 px a unit.
    fireEvent.pointerDown(dial, { pointerId: 1, clientX: 200, pointerType: 'mouse', button: 0 });
    fireEvent.pointerMove(dial, { pointerId: 1, clientX: 228 });
    fireEvent.pointerUp(dial, { pointerId: 1, clientX: 228 });
    expect(onValue).toHaveBeenCalledWith(8, true);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('holds at rest in the detent', () => {
    const { dial, onValue } = setup(0);
    fireEvent.pointerDown(dial, { pointerId: 1, clientX: 200, pointerType: 'mouse', button: 0 });
    fireEvent.pointerMove(dial, { pointerId: 1, clientX: 195 });
    fireEvent.pointerUp(dial, { pointerId: 1 });
    expect(onValue).toHaveBeenLastCalledWith(0, true);
  });

  it('is ten times finer with Shift', () => {
    const { dial, onValue } = setup(2, exposure);
    // Exposure: 10 EV over 672 px; 67 px with Shift is 0.1 EV.
    fireEvent.pointerDown(dial, { pointerId: 1, clientX: 300, pointerType: 'mouse', button: 0 });
    fireEvent.pointerMove(dial, { pointerId: 1, clientX: 367, shiftKey: true });
    fireEvent.pointerUp(dial, { pointerId: 1 });
    expect(onValue.mock.calls.at(-1)?.[0]).toBeCloseTo(2.1, 2);
  });

  it('turns with a sideways scroll and settles into one step', () => {
    vi.useFakeTimers();
    const { dial, onValue, onCommit } = setup(0);
    act(() => {
      dial.dispatchEvent(new WheelEvent('wheel', { deltaX: -34, deltaY: 0, bubbles: true, cancelable: true }));
    });
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(onValue).toHaveBeenCalledWith(10, true);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('leaves an up-and-down scroll to the panel', () => {
    const { dial, onValue } = setup(0);
    const wheel = new WheelEvent('wheel', { deltaX: 0, deltaY: 40, bubbles: true, cancelable: true });
    dial.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(false);
    expect(onValue).not.toHaveBeenCalled();
  });

  it('takes a typed value, clamped to the range', () => {
    const { onValue } = setup(0);
    fireEvent.click(screen.getByRole('button', { name: /Temperature: 0/ }));
    const field = screen.getByRole('textbox', { name: 'Temperature value' });
    fireEvent.change(field, { target: { value: '−140' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onValue).toHaveBeenLastCalledWith(-100, false);
  });
});
