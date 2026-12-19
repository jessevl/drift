/**
 * @file heal.test.ts
 * @description Heal and clone (clone copies, heal matches its surroundings, the patch version equals the whole-picture version, spots apply in order), the automatic source, dehaze (the map, removing and adding haze) and auto tone.
 */
import { describe, expect, it } from 'vitest';
import { analysisImage } from './analysis';
import { autoTone } from './autoTone';
import type { Rect, Rgba8 } from './cpuRender';
import { dehazeMap, dehazePixel } from './dehaze';
import { findHealSource, healCpu, healRect, spotsPx, type Patch } from './heal';
import type { HealSpot } from './local';
import { defaultRecipe } from './recipe';

/** A picture whose left half is `left` and right half `right`, with a dark dot at (dot) when given. */
function halves(w: number, h: number, left: number, right: number, dot?: [number, number]): Rgba8 {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let v = x < w / 2 ? left : right;
      if (dot && Math.hypot(x + 0.5 - dot[0], y + 0.5 - dot[1]) < 3) v = 20;
      data.set([v, v, v, 255], i);
    }
  return { w, h, data };
}

const px = (img: Rgba8, x: number, y: number) => img.data[(y * img.w + x) * 4] ?? -1;
const spot = (patch: Partial<HealSpot>): HealSpot => ({ mode: 'heal', x: 0.25, y: 0.5, sx: 0.75, sy: 0.5, r: 0.05, feather: 10, opacity: 100, ...patch });

describe('heal and clone', () => {
  const img = halves(120, 60, 100, 200, [30.5, 30.5]);

  it('clones the source as it is', () => {
    const out = healCpu(img, spotsPx([spot({ mode: 'clone' })], img.w, img.h));
    expect(px(out, 30, 30)).toBe(200);
    expect(px(out, 5, 5)).toBe(100);
  });

  it('heals: the patch takes on the brightness around the spot', () => {
    const out = healCpu(img, spotsPx([spot({ mode: 'heal' })], img.w, img.h));
    expect(Math.abs(px(out, 30, 30) - 100)).toBeLessThanOrEqual(1);
    expect(px(img, 30, 30)).toBe(20);
  });

  it('leaves everything outside the spot alone and does not touch the source picture', () => {
    const before = Uint8ClampedArray.from(img.data);
    const out = healCpu(img, spotsPx([spot({})], img.w, img.h));
    expect(img.data).toEqual(before);
    for (let y = 0; y < img.h; y++)
      for (let x = 0; x < img.w; x++) if (Math.hypot(x + 0.5 - 30, y + 0.5 - 30) > 7) expect(px(out, x, y)).toBe(px(img, x, y));
  });

  it('gives the same pixels from patches as from the whole picture', () => {
    const spots = spotsPx([spot({ sx: 0.6, sy: 0.4 }), spot({ x: 0.02, y: 0.05, sx: 0.98, sy: 0.95, mode: 'clone' })], img.w, img.h);
    const whole = healCpu(img, spots);
    let cur = img;
    for (const s of spots) {
      const cut = (r: Rect): Patch => {
        const data = new Uint8ClampedArray(r.w * r.h * 4);
        for (let y = 0; y < r.h; y++) data.set(cur.data.subarray(((r.y + y) * cur.w + r.x) * 4, ((r.y + y) * cur.w + r.x + r.w) * 4), y * r.w * 4);
        return { x: r.x, y: r.y, img: { w: r.w, h: r.h, data } };
      };
      const out = healRect(s, cut(s.read), cut(s.readFrom), img.w, img.h);
      const next = Uint8ClampedArray.from(cur.data);
      for (let y = 0; y < s.rect.h; y++) next.set(out.subarray(y * s.rect.w * 4, (y + 1) * s.rect.w * 4), ((s.rect.y + y) * img.w + s.rect.x) * 4);
      cur = { ...img, data: next };
    }
    expect(cur.data).toEqual(whole.data);
  });

  it('finds a clean source next to a blemish', () => {
    const plain = halves(200, 200, 120, 120, [100, 100]);
    const [sx, sy] = findHealSource(plain, 100, 100, 6);
    expect(Math.hypot(sx - 100, sy - 100)).toBeGreaterThan(12);
    expect(sx).toBeGreaterThan(0);
    expect(sy).toBeLessThan(200);
  });

  it('prefers a source that matches the spot’s surroundings', () => {
    const split = halves(200, 100, 60, 220);
    const [sx] = findHealSource(split, 40, 50, 6);
    expect(sx).toBeLessThan(100);
  });
});

describe('dehaze', () => {
  /** A scene of dark and coloured patches behind haze that thickens upwards. */
  function hazy(): { data: Float64Array; w: number; h: number } {
    const w = 64;
    const h = 64;
    const data = new Float64Array(w * h * 3);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const scene = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? [0.05, 0.08, 0.02] : [0.2, 0.06, 0.04];
        const t = 0.3 + 0.6 * (y / h);
        for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = (scene[c] ?? 0) * t + 0.8 * (1 - t);
      }
    return { data, w, h };
  }

  it('finds a bright airlight and a transmission that grows where the haze thins', () => {
    const { data, w, h } = hazy();
    const map = dehazeMap(data, w, h);
    expect(Math.min(...map.air)).toBeGreaterThan(0.5);
    const row = (y: number) => map.t.slice(y * w, (y + 1) * w).reduce((s, v) => s + v, 0) / w;
    expect(row(60)).toBeGreaterThan(row(4));
    for (const v of map.t) expect(v >= 0 && v <= 1).toBe(true);
  });

  it('removes haze with a positive amount and adds it with a negative one', () => {
    const air: [number, number, number] = [0.8, 0.8, 0.8];
    // A scene of (0.3, 0.2, 0.1) seen through transmission 0.5.
    const c: [number, number, number] = [0.55, 0.5, 0.45];
    const clear = dehazePixel(c, 0.5, air, 1);
    expect(clear[0]).toBeCloseTo(0.3, 9);
    expect(clear[0] - clear[2]).toBeGreaterThan(c[0] - c[2]);
    const foggy = dehazePixel(c, 0.5, air, -1);
    expect(foggy[0] - foggy[2]).toBeLessThan(c[0] - c[2]);
    expect(dehazePixel(c, 0.4, air, 0)).toEqual(c);
  });
});

describe('auto tone', () => {
  const flat = (v: number, spread: number) => {
    const w = 64;
    const data = new Uint8ClampedArray(w * w * 4);
    for (let i = 0; i < w * w; i++) {
      const g = Math.max(0, Math.min(255, v + ((i % w) / w - 0.5) * spread));
      data.set([g, g, g, 255], i * 4);
    }
    return analysisImage(data, w, w);
  };

  it('brightens a dark photo and darkens a bright one', () => {
    expect(autoTone(flat(30, 20), defaultRecipe().color).exposure).toBeGreaterThan(1);
    expect(autoTone(flat(230, 20), defaultRecipe().color).exposure).toBeLessThan(0);
  });

  it('adds contrast to a flat photo and keeps every slider in range', () => {
    const light = autoTone(flat(120, 30), defaultRecipe().color);
    expect(light.contrast).toBeGreaterThan(10);
    for (const v of [light.contrast, light.highlights, light.shadows, light.whites, light.blacks]) {
      expect(Number.isInteger(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(100);
    }
  });

  it('barely moves a photo that already uses the whole range', () => {
    const light = autoTone(flat(118, 250), defaultRecipe().color);
    expect(Math.abs(light.exposure)).toBeLessThan(1);
    expect(Math.abs(light.contrast)).toBeLessThanOrEqual(15);
  });
});
