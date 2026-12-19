/**
 * @file Slider.test.tsx
 * @description The restyled slider row beyond the basics in controls.test.tsx: Home and PageUp, a press that jumps to the pointer and a drag that follows it once per frame with one commit, Shift for fine steps, the detent at rest, a typed value (Escape keeps the old one), and the track that previews the effect.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RangeRow } from './Slider';

const def = { id: 'color-temp', label: 'Temperature', min: -100, max: 100, step: 1 };

function setup(value = 0, extra: Partial<typeof def> = {}) {
  const onValue = vi.fn<(v: number, transient: boolean) => void>();
  const onCommit = vi.fn();
  const view = render(<RangeRow def={{ ...def, ...extra }} value={value} onValue={onValue} onCommit={onCommit} />);
  const area = view.container.querySelector<HTMLElement>('[data-slider] .touch-none');
  if (!area) throw new Error('no track');
  // A 200 px track: one unit a pixel.
  vi.spyOn(area, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 200, top: 0, height: 24, right: 300, bottom: 24, x: 100, y: 0, toJSON: () => ({}) });
  return { onValue, onCommit, area, input: screen.getByLabelText('Temperature') };
}

afterEach(() => vi.restoreAllMocks());

describe('RangeRow', () => {
  it('resets with Home and pages with PageUp', () => {
    const { input, onValue } = setup(30);
    fireEvent.keyDown(input, { key: 'Home' });
    fireEvent.keyDown(input, { key: 'PageUp' });
    expect(onValue.mock.calls).toEqual([
      [0, false],
      [50, false],
    ]);
  });

  it('jumps to the pointer and follows the drag, then commits once', () => {
    const { area, onValue, onCommit } = setup(0);
    fireEvent.pointerDown(area, { pointerId: 1, clientX: 250, pointerType: 'mouse', button: 0 });
    fireEvent.pointerMove(area, { pointerId: 1, clientX: 260 });
    fireEvent.pointerUp(area, { pointerId: 1 });
    expect(onValue.mock.calls.at(-1)).toEqual([60, true]);
    expect(onValue.mock.calls.every((c) => c[1])).toBe(true);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('moves ten times finer with Shift, without jumping', () => {
    const { area, onValue } = setup(20);
    fireEvent.pointerDown(area, { pointerId: 1, clientX: 250, pointerType: 'mouse', button: 0, shiftKey: true });
    fireEvent.pointerMove(area, { pointerId: 1, clientX: 280, shiftKey: true });
    fireEvent.pointerUp(area, { pointerId: 1 });
    expect(onValue.mock.calls.at(-1)?.[0]).toBe(23);
  });

  it('clicks into rest when the drag passes close by', () => {
    const { area, onValue } = setup(30);
    fireEvent.pointerDown(area, { pointerId: 1, clientX: 203, pointerType: 'mouse', button: 0 });
    fireEvent.pointerUp(area, { pointerId: 1 });
    expect(onValue.mock.calls.at(-1)).toEqual([0, true]);
  });

  it('takes a typed value, and Escape keeps the old one', () => {
    const { onValue } = setup(5);
    fireEvent.click(screen.getByRole('button', { name: /Temperature: \+5/ }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Temperature value' }), { key: 'Escape' });
    expect(onValue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Temperature: \+5/ }));
    const field = screen.getByRole('textbox', { name: 'Temperature value' });
    fireEvent.change(field, { target: { value: '-12' } });
    fireEvent.blur(field);
    expect(onValue).toHaveBeenLastCalledWith(-12, false);
  });

  it('previews the effect on its track and fills from rest to the value', () => {
    const { container } = render(<RangeRow def={def} value={50} onValue={() => undefined} />);
    const layers = [...container.querySelectorAll<HTMLElement>('[data-slider] span[aria-hidden="true"]')];
    const fill = layers.find((el) => el.style.clipPath);
    expect(fill?.style.background).toContain('oklch');
    expect(fill?.style.clipPath).toBe('inset(0 25% 0 50%)');
  });
});
