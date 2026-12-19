/**
 * @file toolList.test.ts
 * @description The editor's tool list: eight tools in the pipeline's order, which tools hold changes (halation, bloom and grain colour among the Effects), and that a tool's Reset takes back only that tool. Also that every slider of every tool carries an icon and a hint.
 */
import { describe, expect, it } from 'vitest';
import { defaultRecipe, type Recipe } from './engine/recipe';
import { maskSliders, SETTING, addMask, componentSliders } from './localTools';
import { resetTool, TOOLS, toolEdited } from './toolList';
import { BLOOM, BW_MIXER, COLOR, CURVE_REGIONS, EFFECTS, GRADING_BALANCE, GRADING_BLENDING, GRAIN, gradingSliders, HALATION, LIGHT, mixerSliders, STRAIGHTEN, WHITE_BALANCE } from './tools';

const edited = (): Recipe => {
  const r = defaultRecipe();
  r.light.exposure = 1;
  r.color.temp = 10;
  r.effects.clarity = 20;
  r.look = { id: 'portrait-400', amount: 1, grain: true };
  r.geometry.angle = 2;
  return r;
};

describe('toolList', () => {
  it('lists the eight tools', () => {
    expect(TOOLS.map((t) => t.label)).toEqual(['Looks', 'Light', 'Color', 'Curve', 'Effects', 'Crop', 'Heal', 'Masks']);
  });

  it('says which tools hold changes', () => {
    const r = edited();
    expect(TOOLS.filter((t) => toolEdited(t.id, r)).map((t) => t.id)).toEqual(['looks', 'light', 'color', 'effects', 'crop']);
    expect(TOOLS.some((t) => toolEdited(t.id, defaultRecipe()))).toBe(false);
  });

  it('resets one tool and leaves the others', () => {
    const r = resetTool('light', edited());
    expect(r.light.exposure).toBe(0);
    expect(r.color.temp).toBe(10);
    expect(resetTool('color', r).color.temp).toBe(0);
    expect(resetTool('looks', r).look).toBeNull();
    expect(resetTool('crop', r).geometry.angle).toBe(0);
    expect(resetTool('crop', r).effects.clarity).toBe(20);
  });

  it('counts the profile, the B&W mixer, grading blending and grain as changes, and resets them to rest', () => {
    const r = defaultRecipe();
    r.profile = 'mono';
    r.bw.blue = -30;
    r.grading.blending = 70;
    r.effects.grainSize = 60;
    expect(TOOLS.filter((t) => toolEdited(t.id, r)).map((t) => t.id)).toEqual(['color', 'effects']);
    const back = resetTool('effects', resetTool('color', r));
    expect(back).toEqual(defaultRecipe());
  });

  it('counts halation, bloom and grain colour as Effects changes, and resets them to rest', () => {
    for (const change of [{ halation: 20 }, { halationRadius: 70 }, { bloom: 10 }, { bloomWarmth: -30 }, { grainColor: 40 }]) {
      const r = defaultRecipe();
      Object.assign(r.effects, change);
      expect(TOOLS.filter((t) => toolEdited(t.id, r)).map((t) => t.id)).toEqual(['effects']);
      expect(resetTool('effects', r)).toEqual(defaultRecipe());
    }
  });

  it('gives every slider an icon and a hint', () => {
    const r = addMask(addMask(defaultRecipe(), 'luminance'), 'color');
    const defs = [
      ...LIGHT,
      ...WHITE_BALANCE,
      ...COLOR,
      ...EFFECTS,
      ...CURVE_REGIONS,
      ...mixerSliders('red'),
      ...gradingSliders('shadows'),
      ...gradingSliders('global'),
      GRADING_BALANCE,
      GRADING_BLENDING,
      ...GRAIN,
      ...HALATION,
      ...BLOOM,
      ...BW_MIXER,
      STRAIGHTEN,
      maskSliders(0).amount,
      ...maskSliders(0).adjust,
      ...r.masks.flatMap((m, i) => m.components.flatMap((c, k) => componentSliders(i, k, c))),
      ...Object.values(SETTING),
    ];
    for (const def of defs) {
      expect(def.icon, def.id).toBeDefined();
      expect(def.hint, def.id).toMatch(/\w/);
    }
  });
});
