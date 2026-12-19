/**
 * @file cpuRender.test.ts
 * @description The CPU reference pipeline: an untouched recipe gives back the source, each slider and profile moves pixels the way its name says, the grading's default blending weighs as it did, tiles render exactly like the whole picture, and the output is the size the crop asks for.
 */
import { describe, expect, it } from 'vitest';
import { analysisImage, computeMaps } from './analysis';
import { renderCpu, type Rgba8 } from './cpuRender';
import { sceneImage, SCENES } from './fixtures';
import { frameOf } from './geometry';
import { paramsOf } from './params';
import { newComponent, newMask } from './local';
import { defaultRecipe, type Recipe } from './recipe';
import { gradeWeights, smoothstep } from './pixel';

const scene = sceneImage(SCENES[0] ?? { name: '', top: [0, 0, 0], bottom: [0, 0, 0], cloth: [0, 0, 0], skin: 0, light: 0 }, 64, 48);

function render(src: Rgba8, recipe: Recipe, out?: { x: number; y: number; w: number; h: number }) {
  const P = paramsOf(recipe, 42);
  const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
  const frame = frameOf(recipe.geometry, src.w, src.h);
  return { pixels: renderCpu(src, frame, maps, P, out ? { out } : {}), frame };
}

const meanOf = (px: Uint8ClampedArray) => {
  let s = 0;
  for (let i = 0; i < px.length; i += 4) s += ((px[i] ?? 0) + (px[i + 1] ?? 0) + (px[i + 2] ?? 0)) / 3;
  return s / (px.length / 4);
};

describe('renderCpu', () => {
  it('gives back the source for the default recipe (within the dither)', () => {
    const { pixels } = render(scene, defaultRecipe());
    let worst = 0;
    for (let i = 0; i < pixels.length; i++) if (i % 4 !== 3) worst = Math.max(worst, Math.abs((pixels[i] ?? 0) - (scene.data[i] ?? 0)));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it('brightens with exposure and darkens with negative exposure', () => {
    const base = meanOf(render(scene, defaultRecipe()).pixels);
    const up = defaultRecipe();
    up.light.exposure = 1;
    const down = defaultRecipe();
    down.light.exposure = -1;
    expect(meanOf(render(scene, up).pixels)).toBeGreaterThan(base + 10);
    expect(meanOf(render(scene, down).pixels)).toBeLessThan(base - 10);
  });

  it('warms with temperature: red rises against blue', () => {
    const warm = defaultRecipe();
    warm.color.temp = 60;
    const px = render(scene, warm).pixels;
    const base = render(scene, defaultRecipe()).pixels;
    const rb = (p: Uint8ClampedArray) => {
      let s = 0;
      for (let i = 0; i < p.length; i += 4) s += (p[i] ?? 0) - (p[i + 2] ?? 0);
      return s;
    };
    expect(rb(px)).toBeGreaterThan(rb(base));
  });

  it('turns grey with saturation −100', () => {
    const grey = defaultRecipe();
    grey.color.saturation = -100;
    const px = render(scene, grey).pixels;
    for (let i = 0; i < px.length; i += 4) {
      expect(Math.abs((px[i] ?? 0) - (px[i + 2] ?? 0))).toBeLessThanOrEqual(3);
    }
  });

  it('turns black and white with the B&W profile, and its mixer darkens a colour', () => {
    const r = defaultRecipe();
    r.profile = 'mono';
    const px = render(scene, r).pixels;
    for (let i = 0; i < px.length; i += 4) expect(Math.max(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0) - Math.min(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0)).toBeLessThanOrEqual(1);
    const blue: Rgba8 = { w: 4, h: 4, data: new Uint8ClampedArray(64).map((_, i) => [40, 90, 200, 255][i % 4] ?? 0) };
    const dark = defaultRecipe();
    dark.profile = 'mono';
    dark.bw.blue = -100;
    expect(meanOf(render(blue, dark).pixels)).toBeLessThan(meanOf(render(blue, r).pixels) - 15);
  });

  it('makes colours stronger with the Vivid profile', () => {
    const r = defaultRecipe();
    r.profile = 'vivid';
    const spread = (p: Uint8ClampedArray) => {
      let s = 0;
      for (let i = 0; i < p.length; i += 4) s += Math.max(p[i] ?? 0, p[i + 1] ?? 0, p[i + 2] ?? 0) - Math.min(p[i] ?? 0, p[i + 1] ?? 0, p[i + 2] ?? 0);
      return s;
    };
    expect(spread(render(scene, r).pixels)).toBeGreaterThan(spread(render(scene, defaultRecipe()).pixels) * 1.05);
  });

  it('weights the grading wheels as before at the default blending, and overlaps them more with more blending', () => {
    for (const pivot of [0.4, 0.5, 0.6]) {
      for (let L = 0; L <= 1; L += 0.05) {
        const [ws, wm, wh] = gradeWeights(L, pivot, 1);
        const old = [1 - smoothstep(0, pivot, L), smoothstep(pivot, 1, L)] as const;
        expect(ws).toBeCloseTo(old[0], 9);
        expect(wh).toBeCloseTo(old[1], 9);
        expect(wm).toBeCloseTo(Math.max(0, 1 - old[0] - old[1]), 9);
      }
    }
    const overlap = (k: number) => Math.min(gradeWeights(0.55, 0.5, k)[0], gradeWeights(0.55, 0.5, k)[2]);
    expect(overlap(2)).toBeGreaterThan(overlap(1));
    expect(gradeWeights(0.45, 0.5, 0)[2]).toBeLessThan(0.01);
  });

  it('renders tiles exactly like the whole picture, with every pass on', () => {
    const r = defaultRecipe();
    Object.assign(r.light, { exposure: 0.3, highlights: -40, shadows: 30, contrast: 20 });
    Object.assign(r.effects, { clarity: 30, texture: 40, vignette: -30, grain: 50, sharpen: 40 });
    r.geometry.angle = 5;
    r.geometry.crop = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 };
    r.look = { id: 'tungsten-800', amount: 0.8, grain: true };
    const whole = render(scene, r);
    const { outW, outH } = whole.frame;
    const half = Math.floor(outW / 2);
    const left = render(scene, r, { x: 0, y: 0, w: half, h: outH }).pixels;
    const right = render(scene, r, { x: half, y: 0, w: outW - half, h: outH }).pixels;
    for (let y = 0; y < outH; y++) {
      for (let x = 0; x < outW; x++) {
        const tile = x < half ? left : right;
        const tx = x < half ? x : x - half;
        const tw = x < half ? half : outW - half;
        for (let c = 0; c < 3; c++) expect(tile[(y * tw + tx) * 4 + c]).toBe(whole.pixels[(y * outW + x) * 4 + c]);
      }
    }
  });

  it('outputs the cropped and turned size', () => {
    const r = defaultRecipe();
    r.geometry.rotate = 90;
    r.geometry.crop = { x: 0, y: 0, w: 0.5, h: 1 };
    const { frame, pixels } = render(scene, r);
    expect([frame.outW, frame.outH]).toEqual([24, 64]);
    expect(pixels.length).toBe(24 * 64 * 4);
  });

  it('renders tiles exactly like the whole picture with masks, a brush, heal spots and dehaze', () => {
    const r = defaultRecipe();
    r.effects.dehaze = 40;
    r.geometry.angle = -3;
    const brush = newMask('brush', []);
    brush.components = [{ ...newComponent('brush'), strokes: [{ erase: false, size: 0.08, feather: 50, flow: 80, points: [[0.1, 0.2], [0.9, 0.7]] }] }];
    brush.adjust.exposure = 0.8;
    const radial = newMask('radial', [brush]);
    radial.components.push({ ...newComponent('luminance'), op: 'intersect', lo: 20, hi: 90 });
    Object.assign(radial.adjust, { temp: 30, saturation: -40, clarity: 50, highlights: -30, contrast: 20 });
    r.masks = [brush, radial];
    r.heal = [{ mode: 'heal', x: 0.3, y: 0.4, sx: 0.7, sy: 0.6, r: 0.06, feather: 40, opacity: 100 }];
    const whole = render(scene, r);
    const { outW, outH } = whole.frame;
    const top = Math.floor(outH / 2);
    const upper = render(scene, r, { x: 0, y: 0, w: outW, h: top }).pixels;
    const lower = render(scene, r, { x: 0, y: top, w: outW, h: outH - top }).pixels;
    expect(Uint8ClampedArray.from([...upper, ...lower])).toEqual(whole.pixels);
    expect(whole.pixels).not.toEqual(render(scene, defaultRecipe()).pixels);
  });
});
