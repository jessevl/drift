/**
 * @file LocalOverlay.test.tsx
 * @description The tools on the photo: a click adds a heal spot with an automatic source away from it, a spot's pin moves with the arrow keys and Delete removes the selected spot, a radial gradient has three pins, a brush drag adds one simplified stroke and one undo step, and a second finger (a pinch to zoom) takes back what the first one drew.
 */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Rgba8 } from './engine/cpuRender';
import { frameOf } from './engine/geometry';
import { defaultRecipe, type Recipe } from './engine/recipe';
import { addMask, useLocalTools } from './localTools';
import { LocalOverlay } from './LocalOverlay';

const proxy: Rgba8 = { w: 200, h: 100, data: new Uint8ClampedArray(200 * 100 * 4).fill(128) };
const frame = frameOf(defaultRecipe().geometry, proxy.w, proxy.h);

function setup(tool: 'heal' | 'masks', recipe: Recipe, prepare?: (t: ReturnType<typeof useLocalTools>) => void) {
  const tools = renderHook(() => useLocalTools());
  if (prepare) act(() => prepare(tools.result.current));
  const onChange = vi.fn<(r: Recipe, transient?: boolean) => void>();
  const onCommit = vi.fn();
  render(<LocalOverlay tool={tool} recipe={recipe} onChange={onChange} onCommit={onCommit} tools={tools.result.current} frame={frame} proxy={proxy} onPickColor={() => undefined} />);
  const box = screen.getByTestId('local-overlay');
  box.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
  return { onChange, onCommit, box, tools };
}

describe('LocalOverlay', () => {
  it('adds a heal spot where it is clicked, with its source elsewhere', () => {
    const { onChange, box } = setup('heal', defaultRecipe());
    fireEvent.pointerDown(box, { clientX: 100, clientY: 100 });
    const spot = onChange.mock.calls[0]?.[0].heal[0];
    expect(spot?.x).toBeCloseTo(0.25, 6);
    expect(spot?.y).toBeCloseTo(0.5, 6);
    expect(Math.hypot(((spot?.sx ?? 0) - 0.25) * 200, ((spot?.sy ?? 0) - 0.5) * 100)).toBeGreaterThan(8);
  });

  it('moves a spot with the arrow keys and removes the selected one with Delete', () => {
    const spot = { mode: 'heal' as const, x: 0.5, y: 0.5, sx: 0.7, sy: 0.5, r: 0.02, feather: 50, opacity: 100 };
    const { onChange, onCommit, box } = setup('heal', { ...defaultRecipe(), heal: [spot] }, (t) => t.setSelection({ spot: 0, mask: null, component: null }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Spot 1' }), { key: 'ArrowRight' });
    expect(onChange.mock.calls[0]?.[0].heal[0]?.x).toBeCloseTo(0.505, 6);
    expect(onCommit).toHaveBeenCalled();
    fireEvent.keyDown(box, { key: 'Delete' });
    expect(onChange.mock.calls[1]?.[0].heal).toEqual([]);
    expect(screen.getByRole('button', { name: 'Source of spot 1' })).toBeInTheDocument();
  });

  it('shows the pins of the selected mask’s radial gradient', () => {
    setup('masks', addMask(defaultRecipe(), 'radial'), (t) => t.setSelection({ spot: null, mask: 0, component: 0 }));
    expect(screen.getAllByRole('button', { name: /^Radial gradient/ })).toHaveLength(3);
  });

  it('paints a brush stroke as one step', () => {
    const { onChange, onCommit, box } = setup('masks', addMask(defaultRecipe(), 'brush'), (t) => t.setSelection({ spot: null, mask: 0, component: 0 }));
    fireEvent.pointerDown(box, { clientX: 40, clientY: 100 });
    for (let x = 60; x <= 360; x += 20) fireEvent.pointerMove(window, { clientX: x, clientY: 100 });
    fireEvent.pointerUp(window);
    expect(onCommit).toHaveBeenCalledTimes(1);
    const last = onChange.mock.calls[onChange.mock.calls.length - 1]?.[0];
    const comp = last?.masks[0]?.components[0];
    const strokes = comp?.kind === 'brush' ? comp.strokes : [];
    expect(strokes).toHaveLength(1);
    // A straight drag keeps only its two ends.
    expect(strokes[0]?.points).toEqual([
      [0.1, 0.5],
      [0.9, 0.5],
    ]);
  });

  it('takes back a stroke when a pinch begins', () => {
    const recipe = addMask(defaultRecipe(), 'brush');
    const { onChange, onCommit, box } = setup('masks', recipe, (t) => t.setSelection({ spot: null, mask: 0, component: 0 }));
    fireEvent.pointerDown(box, { pointerId: 1, pointerType: 'touch', clientX: 40, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: 'touch', clientX: 200, clientY: 100 });
    fireEvent.pointerDown(window, { pointerId: 2, pointerType: 'touch', clientX: 300, clientY: 100 });
    expect(onChange).toHaveBeenLastCalledWith(recipe, true);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('takes back a new heal spot when a pinch begins', () => {
    const heal = setup('heal', defaultRecipe());
    fireEvent.pointerDown(heal.box, { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100 });
    expect(heal.onChange.mock.calls[0]?.[0].heal).toHaveLength(1);
    fireEvent.pointerDown(window, { pointerId: 2, pointerType: 'touch', clientX: 300, clientY: 100 });
    expect(heal.onChange.mock.calls[heal.onChange.mock.calls.length - 1]?.[0].heal).toEqual([]);
  });
});
