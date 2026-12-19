/**
 * @file MasksSection.test.tsx
 * @description The Masks section and the Heal section: a new mask of a kind is added and selected, the selected mask shows its parts, Amount and eight adjustments, a part can be added and set to subtract; each kind and part says how it is shaped on the photo. Heal: a selected spot follows the size slider, and Delete spot removes it.
 */
import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { defaultRecipe, type Recipe } from './engine/recipe';
import { HealSection } from './HealSection';
import { useLocalTools } from './localTools';
import { MasksSection } from './MasksSection';

function Harness({ initial, phone = false, heal = false }: { initial: Recipe; phone?: boolean; heal?: boolean }) {
  const [recipe, setRecipe] = useState(initial);
  const tools = useLocalTools();
  const props = { recipe, onChange: (r: Recipe) => setRecipe(r), onCommit: () => undefined, tools, phone };
  return (
    <>
      {heal ? <HealSection {...props} /> : <MasksSection {...props} />}
      <output data-testid="recipe">{JSON.stringify(recipe)}</output>
      <button type="button" onClick={() => tools.setSelection({ ...tools.selection, spot: 0 })}>
        select spot
      </button>
    </>
  );
}

const read = (): Recipe => JSON.parse(screen.getByTestId('recipe').textContent ?? '{}') as Recipe;

describe('MasksSection', () => {
  it('adds a mask and shows its controls', () => {
    render(<Harness initial={defaultRecipe()} />);
    fireEvent.click(within(screen.getByRole('group', { name: 'New mask' })).getByRole('button', { name: 'Radial gradient' }));
    expect(read().masks).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Mask 1/ })).toHaveAttribute('aria-pressed', 'true');
    for (const label of ['Amount', 'Exposure', 'Contrast', 'Highlights', 'Shadows', 'Temperature', 'Tint', 'Saturation', 'Clarity', 'Feather']) expect(screen.getByLabelText(label)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Exposure'), { target: { value: '1' } });
    expect(read().masks[0]?.adjust.exposure).toBe(1);
  });

  it('adds a part to the selected mask and inverts it', () => {
    render(<Harness initial={defaultRecipe()} />);
    fireEvent.click(within(screen.getByRole('group', { name: 'New mask' })).getByRole('button', { name: 'Linear gradient' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Add to this mask' })).getByRole('button', { name: 'Luminance range' }));
    expect(read().masks[0]?.components.map((c) => c.kind)).toEqual(['linear', 'luminance']);
    fireEvent.click(screen.getAllByLabelText('Invert')[1] ?? document.body);
    expect(read().masks[0]?.components[1]?.invert).toBe(true);
    expect(screen.getByLabelText('From')).toBeInTheDocument();
  });

  it('says how to shape the selected part and offers paint and erase for a brush', () => {
    render(<Harness initial={defaultRecipe()} phone />);
    expect(screen.getByText(/changes only part of the photo/)).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'New mask' })).getByRole('button', { name: 'Brush' }));
    expect(read().masks[0]?.components[0]?.kind).toBe('brush');
    expect(screen.getByText(/Paint on the photo/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Paint' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Exposure')).toBeInTheDocument();
  });
});

describe('HealSection', () => {
  const spot = { mode: 'heal' as const, x: 0.5, y: 0.5, sx: 0.6, sy: 0.5, r: 0.02, feather: 50, opacity: 100 };

  it('changes the selected spot with the sliders and deletes it', () => {
    render(<Harness initial={{ ...defaultRecipe(), heal: [spot] }} heal />);
    expect(screen.getByText(/1 spot\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'select spot' }));
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '5' } });
    expect(read().heal[0]?.r).toBeCloseTo(0.05, 6);
    fireEvent.click(screen.getByRole('button', { name: 'Clone' }));
    expect(read().heal[0]?.mode).toBe('clone');
    fireEvent.click(screen.getByRole('button', { name: 'Delete spot' }));
    expect(read().heal).toEqual([]);
  });

  it('keeps the settings for the next spot when none is selected', () => {
    const { result } = renderHook(() => useLocalTools());
    act(() => result.current.setHeal({ ...result.current.heal, size: 6 }));
    expect(result.current.heal.size).toBe(6);
  });
});
