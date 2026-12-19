/**
 * @file CurveSection.test.tsx
 * @description The curve tool: channels on a segmented control, a focused point shows input and output steppers that set it exactly, the keyboard nudges it (Alt by one level), Delete removes a middle point but never an end, and a press on the graph adds a point and drags it as one gesture.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CurveSection } from './CurveSection';
import { defaultRecipe, type Recipe } from './engine/recipe';

function Harness({ onRecipe, onCommit = () => undefined }: { onRecipe: (r: Recipe, transient?: boolean) => void; onCommit?: () => void }) {
  const [recipe, setRecipe] = useState(() => {
    const r = defaultRecipe();
    r.curve.rgb = [
      [0, 0],
      [0.5, 0.5],
      [1, 1],
    ];
    return r;
  });
  return (
    <CurveSection
      recipe={recipe}
      onChange={(r, t) => {
        setRecipe(r);
        onRecipe(r, t);
      }}
      onCommit={onCommit}
    />
  );
}

afterEach(() => vi.restoreAllMocks());

describe('CurveSection', () => {
  it('sets a focused point exactly with its steppers', () => {
    const onRecipe = vi.fn();
    render(<Harness onRecipe={onRecipe} />);
    fireEvent.focus(screen.getByRole('slider', { name: /Point 2/ }));
    expect(screen.getByRole('group', { name: 'Point 2' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Increase Output' }), { detail: 0 });
    expect((onRecipe.mock.calls.at(-1)?.[0] as Recipe).curve.rgb[1]?.[1]).toBeCloseTo(129 / 255);
  });

  it('nudges a point with the keys and removes it with Delete, but not an end', () => {
    const onRecipe = vi.fn();
    render(<Harness onRecipe={onRecipe} />);
    const point = screen.getByRole('slider', { name: /Point 2/ });
    fireEvent.keyDown(point, { key: 'ArrowUp', altKey: true });
    expect((onRecipe.mock.calls.at(-1)?.[0] as Recipe).curve.rgb[1]?.[1]).toBeCloseTo(0.5 + 1 / 255);
    fireEvent.keyDown(screen.getByRole('slider', { name: /Point 1/ }), { key: 'Delete' });
    expect(screen.getAllByRole('slider', { name: /Point/ })).toHaveLength(3);
    fireEvent.keyDown(screen.getByRole('slider', { name: /Point 2/ }), { key: 'Delete' });
    expect(screen.getAllByRole('slider', { name: /Point/ })).toHaveLength(2);
  });

  it('edits the chosen channel', () => {
    const onRecipe = vi.fn();
    render(<Harness onRecipe={onRecipe} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Red' }));
    expect(screen.getAllByRole('slider', { name: /Point/ })).toHaveLength(2);
    fireEvent.keyDown(screen.getByRole('slider', { name: /Point 2/ }), { key: 'ArrowDown', shiftKey: true });
    const r = onRecipe.mock.calls.at(-1)?.[0] as Recipe;
    expect(r.curve.r[1]?.[1]).toBeCloseTo(0.95);
    expect(r.curve.rgb).toHaveLength(3);
  });

  it('adds a point with a press and drags it in the same gesture', () => {
    const onRecipe = vi.fn();
    const onCommit = vi.fn();
    render(<Harness onRecipe={onRecipe} onCommit={onCommit} />);
    const graph = screen.getByRole('group', { name: /Tone curve/ });
    vi.spyOn(graph, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerDown(graph, { pointerId: 1, clientX: 50, clientY: 150, pointerType: 'mouse', button: 0 });
    fireEvent.pointerMove(graph, { pointerId: 1, clientX: 50, clientY: 120 });
    fireEvent.pointerUp(graph, { pointerId: 1 });
    const points = (onRecipe.mock.calls.at(-1)?.[0] as Recipe).curve.rgb;
    expect(points).toHaveLength(4);
    expect(points[1]?.[0]).toBeCloseTo(0.25);
    expect(points[1]?.[1]).toBeCloseTo(0.4);
    expect(onRecipe.mock.calls.every((c) => c[1] === true)).toBe(true);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});
