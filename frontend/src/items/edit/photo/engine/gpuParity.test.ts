/**
 * @file gpuParity.test.ts
 * @description The WebGL2 passes against the CPU reference on the fixtures, within 1/255, for every slider group, the profiles and the B&W mixer, every look (offered, retired and legacy), dehaze and the masks (gradients, brush, ranges, the overlay), halation (also of a Display P3 picture, whose channels it works in), bloom, heavy coarse grain past the grain knee and colour grain (on the whole source, and on a tile with the CPU's glow grid as an export renders them), and the heal pass against heal.ts on the whole proxy and on export patches. It runs where the test environment has WebGL2 with float render targets (a browser runner); Node skips it, and glsl.test.ts checks the shader sources instead.
 */
import { describe, expect, it } from 'vitest';
import { analysisImage, computeMaps } from './analysis';
import { glowOfSource, renderCpu, scenePixel } from './cpuRender';
import { hueRamp, nightImage, sceneImage, SCENES } from './fixtures';
import { frameOf } from './geometry';
import { GlowGridBuilder } from './glow';
import { GpuRenderer } from './gpuRender';
import { healCpu, healRect, spotsPx } from './heal';
import { newComponent, newMask } from './local';
import { LEGACY_LOOKS } from './legacyLooks';
import { applyLook, LOOKS, RETIRED_LOOKS } from './looks';
import { paramsOf } from './params';
import { defaultRecipe, type Recipe } from './recipe';

function makeRenderer(): GpuRenderer | null {
  if (typeof OffscreenCanvas === 'undefined' || typeof WebGL2RenderingContext === 'undefined') return null;
  // The export precision: full floats where the device renders them, as a saved photo is made.
  return GpuRenderer.create(new OffscreenCanvas(1, 1), 'export');
}

const gpu = makeRenderer();

function everything(): Recipe {
  const r = defaultRecipe();
  Object.assign(r.light, { exposure: 0.4, highlights: -50, shadows: 40, whites: 20, blacks: -20, contrast: 30 });
  Object.assign(r.color, { temp: 20, tint: -10, vibrance: 30, saturation: 10 });
  r.curve.rgb = [
    [0, 0],
    [0.25, 0.2],
    [0.75, 0.82],
    [1, 1],
  ];
  r.mixer.orange = { h: 10, s: -20, l: 10 };
  r.grading.shadows = { h: 220, c: 30, l: 10 };
  Object.assign(r.effects, { clarity: 40, texture: 40, vignette: -40, grain: 60, sharpen: 50 });
  r.geometry = { ...r.geometry, angle: 4, rotate: 90, flipH: true, crop: { x: 0.1, y: 0.05, w: 0.8, h: 0.85 } };
  return r;
}

function local(): Recipe {
  const r = everything();
  r.effects.dehaze = 50;
  const brush = newMask('brush', []);
  brush.components = [{ ...newComponent('brush'), strokes: [{ erase: false, size: 0.1, feather: 50, flow: 70, points: [[0.2, 0.2], [0.8, 0.6]] }] }];
  brush.adjust.exposure = 0.7;
  const radial = newMask('radial', [brush]);
  radial.components.push({ ...newComponent('color'), op: 'subtract', l: 0.6, a: 0.05, b: 0.05, range: 40 }, { ...newComponent('luminance'), op: 'intersect', invert: true });
  Object.assign(radial.adjust, { temp: -30, tint: 20, saturation: 40, clarity: -50, highlights: -40, shadows: 30, contrast: 25 });
  const linear = newMask('linear', [brush, radial]);
  linear.invert = true;
  linear.amount = 60;
  linear.adjust.saturation = -100;
  r.masks = [brush, radial, linear];
  return r;
}

/** The B&W profile with its mixer and every grading control, and grain of another size and roughness. */
function mono(): Recipe {
  const r = defaultRecipe();
  r.profile = 'mono';
  Object.assign(r.bw, { red: 30, orange: 20, green: -25, blue: -40 });
  r.grading = { shadows: { h: 230, c: 20, l: -10 }, midtones: { h: 60, c: 10, l: 5 }, highlights: { h: 50, c: 15, l: 0 }, global: { h: 30, c: 5, l: 3 }, balance: 30, blending: 80 };
  Object.assign(r.effects, { grain: 50, grainSize: 60, grainRoughness: 80 });
  return r;
}

function vivid(): Recipe {
  const r = defaultRecipe();
  r.profile = 'vivid';
  r.grading = { ...r.grading, shadows: { h: 210, c: 10, l: 0 }, highlights: { h: 45, c: 12, l: 0 }, blending: 20, balance: -40 };
  return r;
}

/** The glows and colour grain, with what feeds the glows (exposure, white balance, dehaze) and a crop. */
function glows(): [string, Recipe][] {
  const fx = (o: Partial<Recipe['effects']>): Recipe => {
    const r = defaultRecipe();
    return { ...r, effects: { ...r.effects, ...o } };
  };
  const fed = fx({ halation: 50, bloom: 40, bloomWarmth: -40, dehaze: 40 });
  fed.light.exposure = 0.6;
  fed.color.temp = 20;
  const cropped = fx({ halation: 50, bloom: 40, dehaze: -40 });
  cropped.geometry = { ...cropped.geometry, angle: 4, rotate: 90, crop: { x: 0.1, y: 0.05, w: 0.8, h: 0.85 } };
  return [
    ['halation', fx({ halation: 70 })],
    ['tight orange halation from a low threshold', fx({ halation: 100, halationRadius: 0, halationThreshold: 10, halationColor: 100 })],
    ['wide halation', fx({ halation: 60, halationRadius: 100 })],
    ['bloom', fx({ bloom: 60 })],
    ['wide warm bloom', fx({ bloom: 100, bloomRadius: 100, bloomWarmth: 80 })],
    ['both glows after exposure, white balance and dehaze', fed],
    ['both glows with added haze and a crop', cropped],
    ['colour grain', fx({ grain: 70, grainColor: 100, grainSize: 50 })],
    ['heavy coarse grain, more than a pixel per grain cell', fx({ grain: 100, grainColor: 60, grainSize: 100, grainRoughness: 20 })],
    ['halation on a healed source', { ...fx({ halation: 60 }), heal: [{ mode: 'heal', x: 0.3, y: 0.4, sx: 0.6, sy: 0.5, r: 0.06, feather: 40, opacity: 100 }] }],
  ];
}

function haze(): Recipe {
  const r = defaultRecipe();
  r.effects.dehaze = -60;
  return r;
}

describe.skipIf(gpu === null)('GPU parity', () => {
  const recipes: [string, Recipe][] = [
    ['default', defaultRecipe()],
    ['everything', everything()],
    ['masks and dehaze', local()],
    ['added haze', haze()],
    ['black and white with grading', mono()],
    ['vivid with tight grading', vivid()],
    ...glows(),
    ...[...LOOKS, ...RETIRED_LOOKS].map((l): [string, Recipe] => [l.id, applyLook(defaultRecipe(), l, 1)]),
    ...LEGACY_LOOKS.map((l): [string, Recipe] => [l.id, { ...defaultRecipe(), look: { id: l.id, amount: 1, grain: true } }]),
  ];
  const sources = [sceneImage(SCENES[0] ?? { name: '', top: [0, 0, 0], bottom: [0, 0, 0], cloth: [0, 0, 0], skin: 0, light: 0 }, 160, 120), hueRamp(144, 36), nightImage(200, 140)];
  for (const [name, recipe] of recipes) {
    it(`matches the CPU reference within 1/255: ${name}`, () => {
      if (!gpu) return;
      for (const src of sources) {
        const P = paramsOf(recipe, 1234);
        const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
        const frame = frameOf(recipe.geometry, src.w, src.h);
        const cpu = renderCpu(src, frame, maps, P);
        gpu.setSource(src);
        const out = gpu.render(frame, maps, P);
        expect(out).not.toBeNull();
        let worst = 0;
        for (let i = 0; i < cpu.length; i++) worst = Math.max(worst, Math.abs((cpu[i] ?? 0) - (out?.[i] ?? 0)));
        expect(worst).toBeLessThanOrEqual(1);
      }
    });
  }

  it('renders the glows of an export tile from the CPU glow grid like the CPU reference', () => {
    if (!gpu) return;
    for (const [, recipe] of glows().filter(([, r]) => r.heal.length === 0 && (r.effects.halation > 0 || r.effects.bloom > 0))) {
      const src = sources[2] ?? hueRamp();
      const P = paramsOf(recipe, 7);
      const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
      const frame = frameOf(recipe.geometry, src.w, src.h);
      const builder = new GlowGridBuilder(src.w, src.h, P);
      builder.add(0, src.h, scenePixel(src.data, src.w, src.h, 0, maps, P));
      const tile = { x: 8, y: 4, w: Math.min(frame.outW - 8, 64), h: Math.min(frame.outH - 4, 48) };
      gpu.setSource(src);
      const out = gpu.render(frame, maps, P, { out: tile, glowGrid: builder.done() });
      const cpu = renderCpu(src, frame, maps, P, { out: tile, glow: glowOfSource(src, maps, P) });
      let worst = 0;
      for (let i = 0; i < cpu.length; i++) worst = Math.max(worst, Math.abs((cpu[i] ?? 0) - (out?.[i] ?? 0)));
      expect(worst).toBeLessThanOrEqual(1);
    }
  });

  it('works halation in a Display P3 picture’s own channels like the CPU reference', () => {
    if (!gpu) return;
    const recipe = defaultRecipe();
    recipe.effects = { ...recipe.effects, halation: 100, halationThreshold: 30, bloom: 30 };
    const src = sources[2] ?? hueRamp();
    const P = paramsOf(recipe, 3, 'display-p3');
    const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
    const frame = frameOf(recipe.geometry, src.w, src.h);
    const cpu = renderCpu(src, frame, maps, P);
    gpu.setSource(src);
    const out = gpu.render(frame, maps, P);
    let worst = 0;
    for (let i = 0; i < cpu.length; i++) worst = Math.max(worst, Math.abs((cpu[i] ?? 0) - (out?.[i] ?? 0)));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('shows the mask overlay like the CPU reference', () => {
    if (!gpu) return;
    const recipe = local();
    const src = sources[0] ?? hueRamp();
    const P = paramsOf(recipe, 1);
    const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
    const frame = frameOf(recipe.geometry, src.w, src.h);
    const cpu = renderCpu(src, frame, maps, P, { overlay: 1 });
    gpu.setSource(src);
    const out = gpu.render(frame, maps, P, { overlay: 1 });
    let worst = 0;
    for (let i = 0; i < cpu.length; i++) worst = Math.max(worst, Math.abs((cpu[i] ?? 0) - (out?.[i] ?? 0)));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('heals like heal.ts, on the whole source and on patches', () => {
    if (!gpu) return;
    const src = sources[0] ?? hueRamp();
    const spots = [
      { mode: 'heal' as const, x: 0.3, y: 0.4, sx: 0.6, sy: 0.5, r: 0.06, feather: 40, opacity: 100 },
      { mode: 'clone' as const, x: 0.02, y: 0.9, sx: 0.9, sy: 0.1, r: 0.04, feather: 10, opacity: 70 },
    ];
    const px = spotsPx(spots, src.w, src.h);
    const healed = healCpu(src, px);
    const recipe = { ...defaultRecipe(), heal: spots };
    const P = paramsOf(recipe, 1);
    const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
    const frame = frameOf(recipe.geometry, src.w, src.h);
    gpu.setSource(src);
    const out = gpu.render(frame, maps, P);
    const cpu = renderCpu(src, frame, maps, P);
    let worst = 0;
    for (let i = 0; i < cpu.length; i++) worst = Math.max(worst, Math.abs((cpu[i] ?? 0) - (out?.[i] ?? 0)));
    expect(worst).toBeLessThanOrEqual(1);
    const whole = { x: 0, y: 0, img: src };
    for (const s of px) {
      const a = healRect(s, whole, whole, src.w, src.h);
      const b = gpu.healPatch(s, whole, whole, [src.w, src.h]);
      for (let i = 0; i < a.length; i++) expect(Math.abs((a[i] ?? 0) - (b[i] ?? 0))).toBeLessThanOrEqual(1);
    }
    expect(healed.data).not.toEqual(src.data);
  });
});
