/**
 * @file LooksSection.test.tsx
 * @description The Looks tool: the 18 film looks and 9 creative looks it offers in their four groups, each with its one-line description, the bold ones labelled Vivid; choosing one writes its values into the sliders and heads the tool with its name; a moved slider marks it edited; Amount applies it again at that strength; "No look" puts the values back; a recipe naming a retired look keeps its name and Amount without the picker offering it; an old recipe's legacy look keeps its name, Amount and Film grain switch; the source is credited.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { defaultRecipe, readRecipe, type Recipe } from './engine/recipe';
import { LooksSection } from './LooksSection';

vi.mock('@/api/userPrefsApi', () => ({ fetchUserPref: vi.fn(async () => null), saveUserPref: vi.fn(async () => undefined) }));

function Harness({ initial }: { initial: Recipe }) {
  const [recipe, setRecipe] = useState(initial);
  return (
    <>
      <LooksSection session={null} recipe={recipe} onChange={(r) => setRecipe(r)} onCommit={() => undefined} onPreview={() => undefined} />
      <button type="button" onClick={() => setRecipe({ ...recipe, light: { ...recipe.light, shadows: recipe.light.shadows + 5 } })}>
        nudge shadows
      </button>
      <output data-testid="recipe">{JSON.stringify(recipe)}</output>
    </>
  );
}

const read = (): Recipe => JSON.parse(screen.getByTestId('recipe').textContent ?? '{}') as Recipe;

describe('LooksSection', () => {
  it('lists the looks in four groups with their descriptions and labels the bold ones Vivid', () => {
    render(<Harness initial={defaultRecipe()} />);
    expect(within(screen.getByRole('region', { name: 'Colour negative' })).getAllByRole('button')).toHaveLength(11);
    expect(within(screen.getByRole('region', { name: 'Slide' })).getAllByRole('button')).toHaveLength(4);
    expect(within(screen.getByRole('region', { name: 'Black and white' })).getAllByRole('button')).toHaveLength(3);
    expect(within(screen.getByRole('region', { name: 'Creative' })).getAllByRole('button')).toHaveLength(9);
    expect(screen.queryByRole('button', { name: 'Fujifilm Pro 400H' })).toBeNull();
    expect(screen.getByRole('button', { name: 'California' })).toHaveAttribute('title', 'Warm, airy coastal light with soft lifted shadows.');
    expect(screen.getByRole('button', { name: 'Fuji Velvia 50, vivid' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kodak Portra 400' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'EmulsionPresets' })).toHaveAttribute('href', 'https://github.com/peva3/EmulsionPresets');
  });

  it('writes a chosen look into the sliders, marks it edited when one moves, and takes it back', () => {
    render(<Harness initial={defaultRecipe()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Kodak Portra 400' }));
    expect(read().light.highlights).toBe(-55);
    expect(read().look).toEqual({ id: 'kodak-portra-400', amount: 1, grain: true });
    expect(screen.getByRole('button', { name: 'Kodak Portra 400' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('· edited')).toBeNull();
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '50' } });
    expect(read().light.highlights).toBe(-27.5);
    fireEvent.click(screen.getByRole('button', { name: 'nudge shadows' }));
    expect(screen.getByText('· edited')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'No look' }));
    expect(read()).toEqual(defaultRecipe());
  });

  it('keeps a retired look’s name and Amount for a recipe that names it', () => {
    const saved = readRecipe({ v: 4, look: { id: 'fujifilm-pro-400h', amount: 1, grain: true }, light: { exposure: 0.4 }, effects: { grain: 21 } });
    render(<Harness initial={saved} />);
    expect(screen.getByText('Fujifilm Pro 400H')).toBeInTheDocument();
    expect(screen.getByText('· earlier look')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '50' } });
    expect(read().look).toEqual({ id: 'fujifilm-pro-400h', amount: 0.5, grain: true });
    expect(read().light.exposure).not.toBe(0.4);
  });

  it('keeps an old recipe’s legacy look with its Amount and Film grain switch', () => {
    render(<Harness initial={readRecipe({ v: 2, look: { id: 'portrait-400', amount: 0.6 } })} />);
    expect(screen.getByText('Portrait 400')).toBeInTheDocument();
    expect(screen.getByText('· earlier look')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Film grain/));
    expect(read().look).toEqual({ id: 'portrait-400', amount: 0.6, grain: false });
    fireEvent.click(screen.getByRole('button', { name: 'No look' }));
    expect(read().look).toBeNull();
  });
});
