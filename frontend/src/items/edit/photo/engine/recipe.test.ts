/**
 * @file recipe.test.ts
 * @description The recipe reader (clamps, drops junk, keeps a valid recipe as it is), the migrations of older formats (version 4's grain Amount and version 5's grain Size onto their new scales, keeping the grain), identity detection, the framing-only "before", and pasting chosen groups.
 */
import { describe, expect, it } from 'vitest';
import { newMask } from './local';
import { paramsOf } from './params';
import { DEFAULT_PASTE_GROUPS, defaultRecipe, framingOnly, grainFromV4, grainSizeFromV5, isIdentity, migrateRecipe, pasteRecipe, readRecipe, RECIPE_VERSION } from './recipe';

describe('recipe', () => {
  it('reads the server recipe and clamps what is out of range', () => {
    const r = readRecipe({ v: 1, light: { exposure: 9, contrast: 8, highlights: 'x' }, geometry: { rotate: 91, crop: { x: 0.9, y: 0, w: 0.5, h: 1 } }, look: { id: 'portrait-400', amount: 0.7 } });
    expect(r.light.exposure).toBe(5);
    expect(r.light.contrast).toBe(8);
    expect(r.light.highlights).toBe(0);
    expect(r.geometry.rotate).toBe(90);
    expect(r.geometry.crop.x).toBeCloseTo(0.5, 6);
    expect(r.look).toEqual({ id: 'portrait-400', amount: 0.7, grain: true });
  });

  it('keeps a recipe it wrote unchanged', () => {
    const r = defaultRecipe();
    r.light.shadows = 32;
    r.curve.rgb = [
      [0, 0],
      [0.3, 0.25],
      [1, 1],
    ];
    expect(readRecipe(JSON.parse(JSON.stringify(r)))).toEqual(r);
  });

  it('knows an untouched recipe', () => {
    expect(isIdentity(defaultRecipe())).toBe(true);
    const r = defaultRecipe();
    r.color.tint = 1;
    expect(isIdentity(r)).toBe(false);
    expect(isIdentity(framingOnly(r))).toBe(true);
  });

  it('pastes only the chosen groups', () => {
    const from = defaultRecipe();
    from.light.exposure = 1;
    from.color.temp = 20;
    from.color.vibrance = 30;
    from.geometry.angle = 3;
    const to = pasteRecipe(defaultRecipe(), from, ['light', 'whiteBalance']);
    expect(to.light.exposure).toBe(1);
    expect(to.color.temp).toBe(20);
    expect(to.color.vibrance).toBe(0);
    expect(to.geometry.angle).toBe(0);
  });

  it('migrates a version 1 recipe: no local edits, no dehaze, every other value kept', () => {
    const v1 = { v: 1, light: { exposure: 0.35 }, effects: { clarity: 10 }, masks: [], look: { id: 'slide-100', amount: 0.5 } };
    expect(migrateRecipe(v1)).toMatchObject({ v: RECIPE_VERSION, masks: [], heal: [], effects: { clarity: 10, dehaze: 0 } });
    const r = readRecipe(v1);
    expect(r.v).toBe(RECIPE_VERSION);
    expect(r.light.exposure).toBe(0.35);
    expect(r.effects).toMatchObject({ clarity: 10, dehaze: 0 });
    expect(r.masks).toEqual([]);
    expect(r.heal).toEqual([]);
    expect(r.look?.amount).toBe(0.5);
    // A recipe without a version is read as version 1.
    expect(readRecipe({ light: { contrast: 8 } }).light.contrast).toBe(8);
  });

  it('migrates a version 2 recipe: grading balance turns round, the new controls read as their defaults', () => {
    const v2 = { v: 2, grading: { shadows: { h: 200, c: 10 }, balance: 40 }, effects: { grain: 30 }, look: { id: 'mono-400', amount: 1, grain: false } };
    const r = readRecipe(v2);
    expect(r.v).toBe(RECIPE_VERSION);
    expect(r.grading.balance).toBe(-40);
    expect(r.grading.shadows).toEqual({ h: 200, c: 10, l: 0 });
    expect(r.grading.global).toEqual({ h: 0, c: 0, l: 0 });
    expect(r.grading.blending).toBe(50);
    expect(r.profile).toBe('color');
    expect(r.bw.blue).toBe(0);
    expect(r.effects).toMatchObject({ grain: grainFromV4(30), grainSize: grainSizeFromV5(25), grainRoughness: 50 });
    expect(r.look).toEqual({ id: 'mono-400', amount: 1, grain: false });
    // A version 3 recipe keeps its balance.
    expect(readRecipe({ ...v2, v: 3 }).grading.balance).toBe(40);
  });

  it('moves a version 4 grain Amount onto the new curve with the same grain, and leaves a version 5 one as it is', () => {
    for (const g of [0, 1, 28, 40, 100]) {
      const r = readRecipe({ v: 4, effects: { grain: g } });
      expect(paramsOf(r).grainAmount, `grain ${g}`).toBeCloseTo((0.12 * g) / 100, 12);
      expect(r.effects.grain).toBeLessThanOrEqual(g);
    }
    // Version 4's strongest grain is light grain on the new curve.
    expect(grainFromV4(100)).toBeCloseTo(18.3, 1);
    expect(readRecipe({ v: 5, effects: { grain: 40 } }).effects.grain).toBe(40);
    expect(paramsOf(readRecipe({ v: 5, effects: { grain: 100 } })).grainAmount).toBe(1);
  });

  it('moves a version 5 grain Size onto the finer scale with the same grain cells, and leaves it alone with grain off', () => {
    for (const size of [0, 10, 25, 40]) {
      const r = readRecipe({ v: 5, effects: { grain: 30, grainSize: size } });
      expect(paramsOf(r).grainCells, `size ${size}`).toBeCloseTo(1600 * 2 ** ((25 - size) / 25), 6);
      expect(r.effects.grainSize).toBeGreaterThanOrEqual(size);
    }
    // Past the new scale's coarsest end (1,000 cells, an old Size of 42) an old Size comes back at it.
    expect(readRecipe({ v: 5, effects: { grain: 30, grainSize: 55 } }).effects.grainSize).toBe(100);
    expect(readRecipe({ v: 5, effects: { grain: 0, grainSize: 40 } }).effects.grainSize).toBe(40);
    expect(readRecipe({ v: 6, effects: { grain: 30, grainSize: 40 } }).effects.grainSize).toBe(40);
  });

  it('reads the profile and the B&W mixer, and drops what is not one', () => {
    const r = readRecipe({ v: 3, profile: 'mono', bw: { blue: -140, red: 25 } });
    expect(r.profile).toBe('mono');
    expect(r.bw.blue).toBe(-100);
    expect(r.bw.red).toBe(25);
    expect(readRecipe({ v: 3, profile: 'sepia' }).profile).toBe('color');
  });

  it('keeps masks and heal spots of a version 2 recipe', () => {
    const r = defaultRecipe();
    r.masks = [newMask('radial', [])];
    r.heal = [{ mode: 'clone', x: 0.2, y: 0.3, sx: 0.4, sy: 0.3, r: 0.02, feather: 40, opacity: 90 }];
    r.effects.dehaze = -30;
    expect(readRecipe(JSON.parse(JSON.stringify(r)))).toEqual(r);
    expect(isIdentity(r)).toBe(false);
  });

  it('leaves heal spots and masks out of a paste unless they are chosen', () => {
    const from = defaultRecipe();
    from.masks = [newMask('linear', [])];
    from.heal = [{ mode: 'heal', x: 0.5, y: 0.5, sx: 0.6, sy: 0.5, r: 0.02, feather: 50, opacity: 100 }];
    expect(pasteRecipe(defaultRecipe(), from, DEFAULT_PASTE_GROUPS).masks).toEqual([]);
    const to = pasteRecipe(defaultRecipe(), from, ['masks', 'heal']);
    expect(to.masks).toEqual(from.masks);
    expect(to.heal).toEqual(from.heal);
  });
});
