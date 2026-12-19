/**
 * @file ColorWheel.test.tsx
 * @description The colour wheel: its puck is a labelled slider that says hue and strength; the keyboard turns the hue and changes the strength; double-click resets; a press on the disc brings the puck there and a drag is transient changes and one commit; Shift keeps the hue.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ColorWheel } from './ColorWheel';
import type { HueStrength } from './wheelMath';

function setup(value: HueStrength = { h: 0, c: 0 }) {
  const onValue = vi.fn<(v: HueStrength, transient: boolean) => void>();
  const onCommit = vi.fn();
  const view = render(<ColorWheel label="Shadows" value={value} onValue={onValue} onCommit={onCommit} size={200} />);
  const disc = view.container.firstElementChild as HTMLElement;
  vi.spyOn(disc, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
  return { onValue, onCommit, disc, puck: screen.getByRole('slider', { name: 'Shadows colour' }) };
}

afterEach(() => vi.restoreAllMocks());

describe('ColorWheel', () => {
  it('says its hue and strength', () => {
    expect(setup({ h: 210, c: 25 }).puck).toHaveAttribute('aria-valuetext', 'Hue 210°, strength 25');
  });

  it('turns and strengthens with the keys, and resets with Home', () => {
    const { puck, onValue } = setup({ h: 30, c: 40 });
    fireEvent.keyDown(puck, { key: 'ArrowRight' });
    fireEvent.keyDown(puck, { key: 'ArrowUp', shiftKey: true });
    fireEvent.keyDown(puck, { key: 'Home' });
    expect(onValue.mock.calls).toEqual([
      [{ h: 31, c: 40 }, false],
      [{ h: 30, c: 50 }, false],
      [{ h: 0, c: 0 }, false],
    ]);
  });

  it('resets on double-click', () => {
    const { disc, onValue } = setup({ h: 30, c: 40 });
    fireEvent.doubleClick(disc);
    expect(onValue).toHaveBeenLastCalledWith({ h: 0, c: 0 }, false);
  });

  it('brings the puck under a press and follows the drag as one gesture', () => {
    const { disc, onValue, onCommit } = setup();
    // Straight up from the centre, half way to the rim: hue 90, strength 50.
    fireEvent.pointerDown(disc, { pointerId: 1, clientX: 100, clientY: 50, pointerType: 'mouse', button: 0 });
    fireEvent.pointerMove(disc, { pointerId: 1, clientX: 50, clientY: 100 });
    fireEvent.pointerUp(disc, { pointerId: 1 });
    expect(onValue.mock.calls.at(-1)).toEqual([{ h: 180, c: 50 }, true]);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('keeps the hue with Shift', () => {
    const { disc, onValue } = setup();
    fireEvent.pointerDown(disc, { pointerId: 1, clientX: 100, clientY: 50, pointerType: 'mouse', button: 0 });
    fireEvent.pointerMove(disc, { pointerId: 1, clientX: 130, clientY: 20, shiftKey: true });
    fireEvent.pointerUp(disc, { pointerId: 1 });
    expect(onValue.mock.calls.at(-1)).toEqual([{ h: 90, c: 80 }, true]);
  });
});
