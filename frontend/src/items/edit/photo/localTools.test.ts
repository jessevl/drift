/**
 * @file localTools.test.ts
 * @description The mask and heal tools' recipe edits: masks and components are added within the limits, a mask loses its last component and goes, the selected mask's sliders read and write its amount and adjustments, a luminance range keeps From under To, spots are moved and removed, and the folded sections' hints.
 */
import { describe, expect, it } from 'vitest';
import { MAX_BRUSH_LAYERS, MAX_MASKS } from './engine/local';
import { defaultRecipe, type Recipe } from './engine/recipe';
import { healHint, masksHint } from './hints';
import { addComponent, addMask, canAddComponent, canAddMask, componentSliders, maskSliders, maskSummary, removeComponent, removeSpot, updateSpot } from './localTools';

const withMask = (): Recipe => addMask(defaultRecipe(), 'radial');

describe('mask edits', () => {
  it('adds a mask with one component and names it', () => {
    const r = addMask(withMask(), 'brush');
    expect(r.masks.map((m) => m.name)).toEqual(['Mask 1', 'Mask 2']);
    expect(r.masks[1]?.components[0]?.kind).toBe('brush');
    const first = addComponent(r, 0, 'luminance').masks[0];
    if (!first) throw new Error('no mask');
    expect(maskSummary(first)).toBe('Radial gradient, Luminance range');
  });

  it('stops at the limits', () => {
    let r = defaultRecipe();
    for (let i = 0; i < MAX_MASKS; i++) r = addMask(r, 'linear');
    expect(canAddMask(r, 'linear')).toBe(false);
    let b = defaultRecipe();
    for (let i = 0; i < MAX_BRUSH_LAYERS; i++) b = addMask(b, 'brush');
    expect(canAddMask(b, 'brush')).toBe(false);
    expect(canAddMask(b, 'radial')).toBe(true);
    expect(canAddComponent(b, 0, 'brush')).toBe(false);
    expect(canAddComponent(b, 0, 'color')).toBe(true);
  });

  it('removes a component, and the mask with its last one', () => {
    const r = addComponent(withMask(), 0, 'color', 'subtract');
    expect(removeComponent(r, 0, 1).masks[0]?.components).toHaveLength(1);
    expect(removeComponent(withMask(), 0, 0).masks).toHaveLength(0);
  });

  it('reads and writes the selected mask through its sliders', () => {
    const { amount, adjust } = maskSliders(0);
    let r = amount.set(withMask(), 40);
    const exposure = adjust.find((d) => d.label === 'Exposure');
    if (!exposure) throw new Error('no exposure slider');
    r = exposure.set(r, 1.5);
    expect(amount.get(r)).toBe(40);
    expect(r.masks[0]?.adjust.exposure).toBe(1.5);
    expect(exposure.max).toBe(4);
    expect(adjust.map((d) => d.label)).toEqual(['Exposure', 'Contrast', 'Highlights', 'Shadows', 'Temperature', 'Tint', 'Saturation', 'Clarity']);
  });

  it('keeps a luminance range in order', () => {
    const r = addComponent(withMask(), 0, 'luminance');
    const c = r.masks[0]?.components[1];
    if (!c) throw new Error('no component');
    const [from, to] = componentSliders(0, 1, c);
    if (!from || !to) throw new Error('no sliders');
    const moved = from.set(r, 90);
    expect(from.get(moved)).toBe(to.get(moved));
  });
});

describe('spot edits and hints', () => {
  const spot = { mode: 'heal' as const, x: 0.5, y: 0.5, sx: 0.6, sy: 0.5, r: 0.02, feather: 50, opacity: 100 };

  it('moves and removes spots', () => {
    const r = { ...defaultRecipe(), heal: [spot, { ...spot, x: 0.1 }] };
    expect(updateSpot(r, 1, (s) => ({ ...s, y: 0.2 })).heal[1]?.y).toBe(0.2);
    expect(removeSpot(r, 0).heal).toEqual([{ ...spot, x: 0.1 }]);
  });

  it('says how many spots and masks there are', () => {
    expect(healHint(defaultRecipe())).toBe('None');
    expect(healHint({ ...defaultRecipe(), heal: [spot] })).toBe('1 spot');
    expect(masksHint(addMask(withMask(), 'linear'))).toBe('2 masks');
  });
});
