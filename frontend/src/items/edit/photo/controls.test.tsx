/**
 * @file controls.test.tsx
 * @description The editor's slider row: labelled, with its icon and a one-line hint that describes the input, shows its value the way the design writes it, double-click resets, Shift and arrow nudges by ten steps, and a pointer drag reports transient changes and one commit.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultRecipe, type Recipe } from './engine/recipe';
import { SliderRow } from './controls';
import { LIGHT } from './tools';

const contrast = LIGHT[1] ?? LIGHT[0];

function setup(value = 8) {
  const recipe = defaultRecipe();
  recipe.light.contrast = value;
  const onChange = vi.fn<(r: Recipe, transient?: boolean) => void>();
  const onCommit = vi.fn();
  if (!contrast) throw new Error('no slider');
  render(<SliderRow def={contrast} recipe={recipe} onChange={onChange} onCommit={onCommit} />);
  return { onChange, onCommit, input: screen.getByLabelText('Contrast') };
}

describe('SliderRow', () => {
  it('is a labelled range showing its signed value', () => {
    const { input } = setup(-56);
    expect(input).toHaveAttribute('type', 'range');
    expect(screen.getByText('−56')).toBeInTheDocument();
  });

  it('describes itself with its hint', () => {
    const { input } = setup(0);
    expect(input).toHaveAccessibleDescription('Pushes darks and lights apart, or together');
  });

  it('resets on double-click', () => {
    const { input, onChange } = setup(30);
    fireEvent.doubleClick(input);
    expect(onChange.mock.calls[0]?.[0].light.contrast).toBe(0);
    expect(onChange.mock.calls[0]?.[1]).toBe(false);
  });

  it('nudges by ten steps with Shift', () => {
    const { input, onChange } = setup(8);
    fireEvent.keyDown(input, { key: 'ArrowUp', shiftKey: true });
    expect(onChange.mock.calls[0]?.[0].light.contrast).toBe(18);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(onChange.mock.calls[1]?.[0].light.contrast).toBe(7);
  });

  it('reports a drag as transient changes and one commit', () => {
    const { input, onChange, onCommit } = setup(0);
    fireEvent.pointerDown(input);
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.change(input, { target: { value: '25' } });
    fireEvent.pointerUp(input);
    expect(onChange.mock.calls.map((c) => c[1])).toEqual([true, true]);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});
