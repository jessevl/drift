/**
 * @file targetMath.test.ts
 * @description The targeted adjustment's band picking: the colour under the pointer is read from the proxy and shared between its nearest bands like the mixer renders it; a grey picks nothing; a drag moves those bands by their share from where the drag began (up raises), clamped, and in black and white it moves the B&W mixer.
 */
import { describe, expect, it } from 'vitest';
import type { Rgba8 } from '../engine/cpuRender';
import { defaultRecipe } from '../engine/recipe';
import { bandWeights, colorAt, dominantBand, proxyPoint, targetedRecipe, UNITS_PER_PX } from './targetMath';

/** A w × h proxy of one colour. */
function flat(r: number, g: number, b: number, w = 6, h = 4): Rgba8 {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([r, g, b, 255], i * 4);
  return { w, h, data };
}

const pick = (src: Rgba8, temp = 0, tint = 0) => bandWeights(colorAt(src, 2, 2, 'srgb', temp, tint));

describe('band picking', () => {
  it('finds the band of a clear colour', () => {
    expect(dominantBand(pick(flat(235, 130, 30)))).toBe('orange');
    expect(dominantBand(pick(flat(40, 90, 220)))).toBe('blue');
    expect(dominantBand(pick(flat(60, 170, 70)))).toBe('green');
    expect(dominantBand(pick(flat(210, 40, 40)))).toBe('red');
  });

  it('shares a colour between its two nearest bands, summing to one', () => {
    const w = pick(flat(235, 130, 30));
    expect(w.reduce((s, v) => s + v, 0)).toBeCloseTo(1);
    expect(w.filter((v) => v > 0.001).length).toBeLessThanOrEqual(2);
  });

  it('picks nothing on a grey', () => {
    const w = pick(flat(128, 128, 128));
    expect(w.every((v) => v === 0)).toBe(true);
    expect(dominantBand(w)).toBeNull();
  });

  it('reads the colour after the white balance', () => {
    // A slightly warm grey turns neutral, then cool, as the temperature goes down.
    expect(colorAt(flat(140, 128, 112), 2, 2, 'srgb', -100, 0).hue).not.toBeCloseTo(colorAt(flat(140, 128, 112), 2, 2, 'srgb', 0, 0).hue, 0);
  });

  it('maps a point of the shown picture to the proxy pixel under it', () => {
    const r = defaultRecipe();
    expect(proxyPoint(r, { w: 100, h: 50 }, 0.5, 0.5)).toEqual([49.5, 24.5]);
    r.geometry.flipH = true;
    expect(proxyPoint(r, { w: 100, h: 50 }, 0.25, 0.5)[0]).toBeCloseTo(74.5);
  });
});

describe('targetedRecipe', () => {
  it('moves each band by its share, from the drag start, up raising', () => {
    const start = defaultRecipe();
    start.mixer.orange.s = 10;
    const weights = [0, 0.75, 0.25, 0, 0, 0, 0, 0];
    const r = targetedRecipe(start, weights, 's', -40);
    expect(r.mixer.orange.s).toBe(Math.round(10 + 40 * UNITS_PER_PX * 0.75));
    expect(r.mixer.yellow.s).toBe(Math.round(40 * UNITS_PER_PX * 0.25));
    expect(r.mixer.red.s).toBe(0);
    expect(r.mixer.orange.h).toBe(0);
    expect(start.mixer.orange.s).toBe(10);
  });

  it('changes hue or luminance when asked, and clamps', () => {
    const r = targetedRecipe(defaultRecipe(), [1, 0, 0, 0, 0, 0, 0, 0], 'l', 1000);
    expect(r.mixer.red.l).toBe(-100);
    expect(targetedRecipe(defaultRecipe(), [1, 0, 0, 0, 0, 0, 0, 0], 'h', -20).mixer.red.h).toBe(10);
  });

  it('moves the B&W mixer in black and white', () => {
    const start = { ...defaultRecipe(), profile: 'mono' as const };
    const r = targetedRecipe(start, [0, 0, 0, 0, 0, 1, 0, 0], 's', -60);
    expect(r.bw.blue).toBe(30);
    expect(r.mixer.blue.s).toBe(0);
  });
});
