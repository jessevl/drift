/**
 * @file looks.test.ts
 * @description The looks. The 18 film looks and 9 creative looks the picker offers: their names, groups and order, that each creative look keeps skin natural (no pink, green or orange skin), that applying one writes its values into the sliders (scaled by Amount), that a moved slider marks it edited and "No look" restores neutral, and that each renders within its own measured guardrail limits (lookLimits.json; `make looks-limits` measures them again after a deliberate change). The nine retired looks: still resolved for the recipes that name them, which render from their sliders exactly as before, and each still within mean ΔE2000 3 of the offered look it was retired for. The nine legacy looks: still resolved for old recipes, inside their file limits, and passing the general guardrails at 100% as before. And CIEDE2000 against its published values.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LEGACY_LOOK_FILES } from '@/generated/looks';
import { checkLook, deltaE2000, failedLimits, LIMITS, limitsOf, meanDeltaE, renderLook, SKIN_NATURAL, srgbToLab, type LookLimits } from './guardrails';
import { hueRamp, nightImage, sceneImage, SCENES } from './fixtures';
import { LEGACY_LOOKS, readLegacyLook } from './legacyLooks';
import LOOK_LIMITS from './lookLimits.json';
import { applyLook, clearLook, lookById, lookEdited, LOOKS, RETIRED_LOOKS } from './looks';
import { analysisImage, computeMaps } from './analysis';
import { renderCpu } from './cpuRender';
import { frameOf } from './geometry';
import { paramsOf } from './params';
import { defaultRecipe, readRecipe } from './recipe';

describe('look files', () => {
  it('offers 18 film looks with their brand names and 9 creative looks, grouped, in order', () => {
    expect(LOOKS.map((l) => `${l.group}:${l.name}`)).toEqual([
      'negative:Kodak Portra 160',
      'negative:Kodak Portra 400',
      'negative:Kodak Portra 800',
      'negative:Kodak Gold 200',
      'negative:Kodak Ektar 100',
      'negative:Kodak ColorPlus 200',
      'negative:Fujicolor C200',
      'negative:CineStill 50D',
      'negative:CineStill 800T',
      'negative:Fujifilm Classic Chrome',
      'negative:Fujifilm Classic Negative',
      'slide:Fuji Velvia 50',
      'slide:Fuji Astia 100F',
      'slide:Kodachrome 64',
      'slide:Kodak Ektachrome E100',
      'mono:Kodak Tri-X 400',
      'mono:Ilford Delta 3200',
      'mono:Fujifilm Acros',
      'creative:California',
      'creative:Golden Hour',
      'creative:Soft Matte',
      'creative:Nordic',
      'creative:Pastel',
      'creative:Seventies',
      'creative:Bleach Bypass',
      'creative:Diffusion',
      'creative:Moody',
    ]);
    for (const l of LOOKS) expect(l.retiredFor, l.id).toBeNull();
    for (const l of LOOKS) expect(l.note.length, l.id).toBeGreaterThan(10);
    for (const l of LOOKS) expect(l.settings.profile === 'mono', l.id).toBe(l.group === 'mono');
    for (const l of LOOKS.filter((x) => x.group === 'slide')) expect(l.settings.profile, l.id).toBe('vivid');
  });

  it('keeps the nine legacy looks for old recipes, inside their limits as written', () => {
    expect(LEGACY_LOOKS.map((l) => l.id)).toEqual(['portrait-160', 'portrait-400', 'everyday-200', 'tungsten-800', 'slide-100', 'slide-50', 'mono-fine-100', 'mono-400', 'mono-3200']);
    for (const raw of LEGACY_LOOK_FILES) {
      const read = readLegacyLook(raw);
      expect(read).not.toBeNull();
      const look = raw as { curve: { blackLift: number }; split: { shadows: { c: number }; highlights: { c: number } }; halation: unknown; id: string };
      expect(look.curve.blackLift).toBeLessThanOrEqual(0.03);
      expect(look.split.shadows.c).toBeLessThanOrEqual(4);
      expect(look.split.highlights.c).toBeLessThanOrEqual(4);
      expect(look.halation !== null).toBe(look.id === 'tungsten-800');
      expect(read?.curve.blackLift).toBe(look.curve.blackLift);
    }
  });
});

describe('retired looks', () => {
  it('are the nine nearly-alike looks, each naming the offered look it was retired for', () => {
    expect(RETIRED_LOOKS.map((l) => `${l.id}>${l.retiredFor}`)).toEqual([
      'kodak-ultramax-400>kodak-ektar-100',
      'fuji-superia-x-tra-400>fujicolor-c200',
      'fujifilm-pro-400h>kodak-portra-400',
      'fuji-provia-100f>kodak-ektachrome-e100',
      'ilford-hp5-plus>fujifilm-acros',
      'kodak-t-max-100>kodak-tri-x-400',
      'ilford-pan-f-plus-50>fujifilm-acros',
      'ilford-fp4-plus-125>fujifilm-acros',
      'riviera>kodak-colorplus-200',
    ]);
    for (const l of RETIRED_LOOKS) {
      expect(lookById(l.id)).toBe(l);
      expect(LOOKS.some((o) => o.id === l.retiredFor)).toBe(true);
    }
  });

  it('render a recipe that names one from its sliders, exactly as before, unedited, with Amount still working', () => {
    const pro = lookById('fujifilm-pro-400h');
    if (!pro) throw new Error('missing look');
    const saved = readRecipe(JSON.parse(JSON.stringify(applyLook(defaultRecipe(), pro, 0.8))));
    expect(lookEdited(saved)).toBe(false);
    const src = sceneImage(SCENES[1] ?? { name: '', top: [0, 0, 0], bottom: [0, 0, 0], cloth: [0, 0, 0], skin: 0, light: 0 });
    const render = (r: typeof saved) => {
      const P = paramsOf(r, 5);
      return renderCpu(src, frameOf(r.geometry, src.w, src.h), computeMaps(analysisImage(src.data, src.w, src.h), P), P);
    };
    // The id only names the look: the same sliders without it render the same pixels.
    expect(render(saved)).toEqual(render({ ...saved, look: null }));
    expect(applyLook(saved, pro, 1).look).toEqual({ id: 'fujifilm-pro-400h', amount: 1, grain: true });
  });

  it('stay within mean ΔE2000 3 of the offered look each was retired for, over every fixture’s pixels', () => {
    const all = [...fixtures.map((f) => f.image), nightImage(240, 160)];
    const pixels = all.reduce((n, f) => n + f.w * f.h, 0);
    for (const l of RETIRED_LOOKS) {
      const sum = all.reduce((acc, f) => acc + meanDeltaE(renderLook(f, l.id, true), renderLook(f, l.retiredFor, true)) * f.w * f.h, 0);
      expect(sum / pixels, l.id).toBeLessThan(3);
    }
  }, 60_000);
});

describe('applying a look', () => {
  const portra = lookById('kodak-portra-400');

  it('writes the look into the sliders and keeps the photo’s own white balance and framing', () => {
    if (!portra) throw new Error('missing look');
    const before = defaultRecipe();
    before.color.temp = 12;
    before.geometry.angle = 3;
    before.light.contrast = 40;
    const r = applyLook(before, portra, 1);
    expect(r.look).toEqual({ id: 'kodak-portra-400', amount: 1, grain: true });
    expect(r.light).toEqual({ exposure: 0.5, contrast: -7.5, highlights: -55, shadows: 32, whites: -2, blacks: 12 });
    expect(r.mixer.green).toEqual({ h: -15, s: -22.5, l: 0 });
    expect(r.effects).toMatchObject({ grain: 28, grainSize: 35, grainRoughness: 50, sharpen: 10 });
    expect(r.grading.highlights.c).toBe(12);
    expect(r.color.temp).toBe(12);
    expect(r.geometry.angle).toBe(3);
    expect(lookEdited(r)).toBe(false);
    // A saved recipe reads back as the same look, unedited.
    expect(lookEdited(readRecipe(JSON.parse(JSON.stringify(r))))).toBe(false);
  });

  it('scales the values from neutral with Amount, curves included', () => {
    const velvia = lookById('fuji-velvia-50');
    if (!velvia) throw new Error('missing look');
    const half = applyLook(defaultRecipe(), velvia, 0.5);
    expect(half.light.contrast).toBe(20);
    expect(half.grading.blending).toBe(62.5);
    expect(half.effects.grainSize).toBe(17.5);
    expect(half.profile).toBe('vivid');
    const full = applyLook(defaultRecipe(), velvia, 1);
    for (const [i, [x, y]] of half.curve.rgb.entries()) expect(y).toBeCloseTo(x + ((full.curve.rgb[i]?.[1] ?? 0) - x) / 2, 3);
  });

  it('marks a moved slider as edited, and "No look" puts every look value back to neutral', () => {
    if (!portra) throw new Error('missing look');
    const r = applyLook(defaultRecipe(), portra, 0.8);
    r.light.shadows += 5;
    expect(lookEdited(r)).toBe(true);
    const none = clearLook({ ...r, color: { ...r.color, temp: 7 } });
    expect(none).toEqual({ ...defaultRecipe(), color: { ...defaultRecipe().color, temp: 7 } });
  });

  it('replaces the values of the look before', () => {
    const triX = lookById('kodak-tri-x-400');
    if (!portra || !triX) throw new Error('missing look');
    const r = applyLook(applyLook(defaultRecipe(), portra, 1), triX, 1);
    expect(r).toEqual(applyLook(defaultRecipe(), triX, 1));
    expect(r.profile).toBe('mono');
  });

  it('renders an old recipe with a legacy look through the legacy profile, as before', () => {
    const r = readRecipe({ v: 2, look: { id: 'portrait-400', amount: 0.7, grain: false } });
    const P = paramsOf(r, 1);
    expect(P.look).not.toBeNull();
    expect(P.lookAmount).toBe(0.7);
    expect(lookEdited(r)).toBe(false);
    if (portra) expect(paramsOf(applyLook(defaultRecipe(), portra, 1), 1).look).toBeNull();
  });
});

describe('CIEDE2000', () => {
  // Pairs and expected values from Sharma, Wu and Dalal (2005), table 1.
  it.each([
    [[50, 2.6772, -79.7751], [50, 0, -82.7485], 2.0425],
    [[50, -1.3802, -84.2814], [50, 0, -82.7485], 1.0],
    [[50, 2.5, 0], [73, 25, -18], 27.1492],
    [[60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387], 1.2644],
  ] as [[number, number, number], [number, number, number], number][])('matches the published value %#', (a, b, expected) => {
    expect(deltaE2000(a, b)).toBeCloseTo(expected, 3);
  });

  it('puts sRGB white at L 100', () => {
    expect(srgbToLab(255, 255, 255)[0]).toBeCloseTo(100, 2);
  });
});

const fixtures = [...SCENES.map((s) => ({ name: s.name, image: sceneImage(s), skin: true })), { name: 'Hue ramp', image: hueRamp(), skin: false }];

describe('legacy look guardrails at 100%', () => {
  for (const look of LEGACY_LOOKS) {
    it(`${look.name} passes on every fixture`, () => {
      for (const f of fixtures) {
        const c = checkLook(f.image, look.id, f.skin);
        const where = `${look.name} on ${f.name}: ${JSON.stringify(c)}`;
        expect(c.clipped, where).toBeLessThanOrEqual(LIMITS.clipped);
        if (look.group === 'mono') {
          expect(c.maxChroma, where).toBeLessThanOrEqual(LIMITS.monoChroma);
          continue;
        }
        expect(c.skinDeltaE, where).toBeLessThanOrEqual(LIMITS.skinDeltaE);
        expect(c.skinHue, where).toBeLessThanOrEqual(LIMITS.skinHue);
        expect(Math.abs(c.chroma), where).toBeLessThanOrEqual(LIMITS.chroma);
        expect(c.bandRotation, where).toBeLessThanOrEqual(LIMITS.bandRotation);
      }
    });
  }
});

const update = process.env.LOOKS_LIMITS_UPDATE === '1';
const limits = LOOK_LIMITS as Record<string, LookLimits>;

describe('look guardrails at 100%, against each look’s own limits', () => {
  const measured: Record<string, LookLimits> = {};
  for (const look of LOOKS) {
    it(`${look.name} stays within its limits on every fixture`, () => {
      const runs = fixtures.map((f) => ({ name: f.name, skin: f.skin, checks: checkLook(f.image, look.id, f.skin) }));
      measured[look.id] = limitsOf(runs, look.group === 'mono', look.group === 'creative');
      if (update) return;
      const own = limits[look.id];
      expect(own, `${look.id} has no limits: run make looks-limits`).toBeDefined();
      if (!own) return;
      for (const r of runs) expect(failedLimits(r.checks, own, r.skin), `${look.name} on ${r.name}: ${JSON.stringify(r.checks)}`).toEqual([]);
      expect(look.vivid).toBe(own.vivid);
    });
  }

  for (const look of LOOKS.filter((l) => l.group === 'creative')) {
    it(`${look.name} keeps skin natural on every portrait`, () => {
      for (const f of fixtures.filter((x) => x.skin)) {
        const c = checkLook(f.image, look.id, true);
        const where = `${look.name} on ${f.name}: hue ${c.skinHueAfter.toFixed(1)}°, saturation ×${c.skinSaturationRatio.toFixed(2)}`;
        expect(c.skinSaturationRatio, where).toBeLessThanOrEqual(SKIN_NATURAL.saturationMax);
        if (c.skinSaturationRatio < SKIN_NATURAL.mutedBelow) continue;
        expect(c.skinHueAfter, where).toBeGreaterThanOrEqual(SKIN_NATURAL.hueMin);
        expect(c.skinHueAfter, where).toBeLessThanOrEqual(SKIN_NATURAL.hueMax);
      }
    });
  }

  it('has limits for exactly the looks that ship', () => {
    if (update) {
      writeFileSync(fileURLToPath(new URL('./lookLimits.json', import.meta.url)), `${JSON.stringify(measured, null, 2)}\n`);
      return;
    }
    expect(Object.keys(limits).sort()).toEqual(LOOKS.map((l) => l.id).sort());
  });
});
