/**
 * @file glow.test.ts
 * @description The glows' CPU reference: the grid's cells cover every source pixel once (the integer rule the GPU pass uses), a blur keeps the light it spreads, wide blurs run on deeper levels, the sliders map to sigmas relative to the diagonal, halation comes only from near-clipped light (lamps, a glint, a red neon tube, a blown window; never a lit window, a white wall or a bright sky), is red and spreads red widest, starts at the light's own soft edge and falls off smoothly without a ring, and stays tasteful at 100; bloom lowers micro-contrast without brightening a plain area, the glows are the same at proxy and full size, and off means untouched.
 */
import { describe, expect, it } from 'vitest';
import { analysisImage, computeMaps } from './analysis';
import { glowOfSource, renderCpu, type Rgba8 } from './cpuRender';
import { nightImage } from './fixtures';
import { frameOf } from './geometry';
import { mul3, SPACES } from './color';
import { blurGrid, blurPlan, bloomOf, cellStart, gridSize, halationOf, halationSource, maxLevel, reduce, sampleGlow, sigmaCells, GLOW_GRID } from './glow';
import { paramsOf } from './params';
import { defaultRecipe, type Recipe } from './recipe';

const withFx = (o: Partial<Recipe['effects']>): Recipe => {
  const r = defaultRecipe();
  return { ...r, effects: { ...r.effects, ...o } };
};

function render(src: Rgba8, r: Recipe): Uint8ClampedArray {
  const P = paramsOf(r, 3);
  const maps = computeMaps(analysisImage(src.data, src.w, src.h), P);
  return renderCpu(src, frameOf(r.geometry, src.w, src.h), maps, P);
}

/** A uniform grey picture. */
function flat(w: number, h: number, v: number): Rgba8 {
  const data = new Uint8ClampedArray(w * h * 4).fill(v);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { w, h, data };
}

describe('the glow grid', () => {
  it('assigns every source pixel to exactly the cell its centre falls in', () => {
    for (const [n, N] of [
      [768, 1731],
      [7, 20],
      [96, 96],
      [768, 6000],
    ] as const) {
      expect(cellStart(0, n, N)).toBe(0);
      expect(cellStart(n, n, N)).toBe(N);
      for (let i = 0; i < n; i++) {
        const a = cellStart(i, n, N);
        const b = cellStart(i + 1, n, N);
        expect(b).toBeGreaterThan(a);
        for (let x = a; x < b; x++) expect(Math.floor(((2 * x + 1) * n) / (2 * N))).toBe(i);
      }
    }
  });

  it('has at most GLOW_GRID cells on the long edge and one cell per pixel below that', () => {
    expect(gridSize(6000, 4000)).toEqual([GLOW_GRID, 512]);
    expect(gridSize(1731, 1154)).toEqual([GLOW_GRID, 512]);
    expect(gridSize(120, 96)).toEqual([120, 96]);
  });
});

describe('the blur', () => {
  it('keeps the light it spreads and spreads it symmetrically', () => {
    const w = 33;
    const h = 21;
    const data = new Float32Array(w * h * 3);
    data[(10 * w + 16) * 3] = 1;
    const plan = blurPlan(2.5, w, h);
    const out = blurGrid(data, w, h, plan.kernel);
    let sum = 0;
    for (let i = 0; i < w * h; i++) sum += out[i * 3] ?? 0;
    expect(sum).toBeCloseTo(1, 5);
    expect(out[(10 * w + 14) * 3]).toBeCloseTo(out[(10 * w + 18) * 3] ?? 0, 6);
    expect(out[(10 * w + 16) * 3 + 1]).toBe(0);
  });

  it('runs wide blurs on deeper levels with a kernel of two to four cells', () => {
    expect(blurPlan(1, 768, 512).level).toBe(0);
    expect(blurPlan(9, 768, 512).level).toBe(2);
    const wide = blurPlan(40, 768, 512);
    expect(wide.level).toBe(4);
    expect(wide.kernel.length - 1).toBe(Math.ceil(3 * (40 / 16)));
    expect(blurPlan(1000, 768, 512).level).toBe(maxLevel(768, 512));
    expect(blurPlan(0.1, 768, 512).kernel).toEqual(Float32Array.from([1]));
  });

  it('reduces by averaging 2 × 2 cells, an odd edge with itself', () => {
    const data = Float32Array.from([1, 0, 0, 3, 0, 0, 5, 0, 0, 2, 0, 0, 4, 0, 0, 6, 0, 0]);
    const r = reduce(data, 3, 2);
    expect([r.w, r.h]).toEqual([2, 1]);
    expect(r.data[0]).toBeCloseTo(2.5, 6);
    expect(r.data[3]).toBeCloseTo(5.5, 6);
  });
});

describe('the sliders', () => {
  it('size the glows relative to the diagonal, so a radius means the same at any size', () => {
    const h = halationOf({ halation: 50, halationRadius: 50, halationThreshold: 60, halationColor: 30 });
    expect(h?.wide).toBeCloseTo(0.0065 * 2 ** (50 / 30), 9);
    expect(h?.core).toBeCloseTo(0.35 * (h?.wide ?? 0), 9);
    expect(sigmaCells(0.01, 768, 512) / Math.hypot(768, 512)).toBeCloseTo(0.01, 9);
    expect(bloomOf({ bloom: 0, bloomRadius: 50, bloomWarmth: 0 })).toBeNull();
    expect(halationOf({ halation: 0, halationRadius: 50, halationThreshold: 60, halationColor: 30 })).toBeNull();
  });

  it('turn halation from deep red to orange, never blue', () => {
    const red = halationOf({ halation: 50, halationRadius: 50, halationThreshold: 60, halationColor: 0 });
    const orange = halationOf({ halation: 50, halationRadius: 50, halationThreshold: 60, halationColor: 100 });
    expect(red?.tint[0]).toBe(1);
    expect(orange?.tint[1] ?? 0).toBeGreaterThan(red?.tint[1] ?? 1);
    for (const t of [red?.tint, orange?.tint]) expect(t?.[2] ?? 1).toBeLessThan(t?.[1] ?? 0);
  });

  it('warm and cool the bloom without changing its brightness', () => {
    const warm = bloomOf({ bloom: 50, bloomRadius: 50, bloomWarmth: 100 });
    const cool = bloomOf({ bloom: 50, bloomRadius: 50, bloomWarmth: -100 });
    expect(warm?.tint[0] ?? 0).toBeGreaterThan(warm?.tint[2] ?? 1);
    expect(cool?.tint[2] ?? 0).toBeGreaterThan(cool?.tint[0] ?? 1);
  });

  it('let only near-clipped light into halation, counting clipped light many times over', () => {
    const h = halationOf({ halation: 50, halationRadius: 50, halationThreshold: 70, halationColor: 30 });
    if (!h) throw new Error('halation off');
    expect(h.threshold).toBeCloseTo(0.925, 9);
    // A white wall, a bright sky and a lit window are not sources; past the knee, light counts, clipped light most.
    const work = (c: [number, number, number]) => mul3(SPACES.srgb.toWork, c);
    expect(halationSource(work([0.8, 0.8, 0.8]), h.threshold, h.clip)).toEqual([0, 0, 0]);
    expect(halationSource(work([0.83, 0.4, 0.1]), h.threshold, h.clip)).toEqual([0, 0, 0]);
    const knee = halationSource(work([0.9, 0.9, 0.9]), h.threshold, h.clip);
    const at = halationSource(work([0.95, 0.95, 0.95]), h.threshold, h.clip);
    const clipped = halationSource(work([1, 1, 1]), h.threshold, h.clip);
    expect(knee[0]).toBeGreaterThan(0);
    expect(at[0]).toBeGreaterThan(knee[0]);
    expect(clipped[0]).toBeGreaterThan(10 * at[0]);
    // A red neon tube's clipped red makes it a source, its own colour kept.
    const neon = halationSource(work([1, 0.02, 0.15]), h.threshold, h.clip);
    expect(neon[0]).toBeGreaterThan(100);
    expect(neon[1]).toBe(0);
    // A blue tube or a sky whose blue is clipped spreads no red.
    const blue = halationSource(work([0.02, 0.19, 1]), h.threshold, h.clip);
    expect(blue[0]).toBe(0);
    expect(blue[2]).toBeGreaterThan(100);
  });

  it('take the threshold through the exposure, so brightening a photo makes no new sources', () => {
    const fx = { halation: 50, halationRadius: 50, halationThreshold: 70, halationColor: 30 };
    const plain = halationOf(fx);
    const bright = halationOf(fx, 2);
    expect(bright?.threshold).toBeCloseTo(2 * (plain?.threshold ?? 0), 9);
    expect(bright?.clip).toBe(2);
    expect(halationSource(mul3(SPACES.srgb.toWork, [1.6, 1.6, 1.6]), bright?.threshold ?? 0, bright?.clip ?? 1)).toEqual([0, 0, 0]);
  });
});

describe('rendered', () => {
  const night = nightImage(240, 160);

  it('change nothing when off', () => {
    expect(render(night, withFx({ halationRadius: 10, bloomWarmth: 50, halationColor: 90 }))).toEqual(render(night, defaultRecipe()));
  });

  const px = (im: Uint8ClampedArray, x: number, y: number): [number, number, number] => {
    const i = (y * 240 + x) * 4;
    return [im[i] ?? 0, im[i + 1] ?? 0, im[i + 2] ?? 0];
  };

  it('add a red glow around the lamps, red spreading widest', () => {
    const P = paramsOf(withFx({ halation: 70 }), 1);
    const maps = computeMaps(analysisImage(night.data, night.w, night.h), P);
    const g = glowOfSource(night, maps, P);
    // Next to the middle lamp (0.52, 0.26), in the dark sky.
    const near = sampleGlow(g, Math.round(0.52 * 240) + 4, Math.round(0.26 * 160));
    const far = sampleGlow(g, Math.round(0.52 * 240) + 10, Math.round(0.26 * 160));
    expect(near.halCore[0]).toBeGreaterThan(0);
    expect(far.halWide[0] / near.halWide[0]).toBeGreaterThan(far.halCore[0] / Math.max(1e-9, near.halCore[0]));
    const before = render(night, defaultRecipe());
    const after = render(night, withFx({ halation: 70 }));
    const [r0, g0, b0] = px(before, 129, 42);
    const [r1, g1, b1] = px(after, 129, 42);
    expect(r1 - r0).toBeGreaterThan(30);
    expect(r1 - r0).toBeGreaterThan(5 * Math.max(1, g1 - g0));
    expect(b1).toBe(b0);
  });

  it('start at the light’s own soft edge and fall off smoothly, with no gap and no ring', () => {
    const before = render(night, defaultRecipe());
    const after = render(night, withFx({ halation: 100 }));
    // Along the middle lamp's row: its soft edge at x 128 is warmed, the halo is strongest just past it and then only falls.
    const gain = Array.from({ length: 34 }, (_, k) => (px(after, 128 + k, 42)[0] ?? 0) - (px(before, 128 + k, 42)[0] ?? 0));
    expect(gain[0]).toBeGreaterThan(15);
    expect(gain[1]).toBeGreaterThan(45);
    for (let k = 2; k < gain.length; k++) {
      expect(gain[k] ?? 0, `x ${128 + k}: ${gain.join(' ')}`).toBeLessThanOrEqual((gain[k - 1] ?? 0) + 1);
      // A smooth roll-off: no pixel loses more than a few levels to the next, so no bright ring at the edge.
      expect((gain[k - 1] ?? 0) - (gain[k] ?? 0), `x ${128 + k}: ${gain.join(' ')}`).toBeLessThanOrEqual(8);
    }
    // A long, soft tail: still there four lamp radii out, gone by eleven.
    expect(gain[12]).toBeGreaterThan(5);
    expect(gain[33]).toBeLessThanOrEqual(1);
    // The lamp's blown core stays white.
    expect(px(after, 125, 42)).toEqual(px(before, 125, 42));
  });

  it('spread a clipped red neon tube’s red, not a blue tube’s, and never outline lit windows, a white wall or a bright sky', () => {
    const before = render(night, defaultRecipe());
    const after = render(night, withFx({ halation: 100 }));
    const added = (x: number, y: number) => (px(after, x, y)[0] ?? 0) - (px(before, x, y)[0] ?? 0);
    // Above the red tube (rows 106 to 108), below the blue one (rows 115 to 117).
    expect(added(45, 103)).toBeGreaterThan(80);
    // The blue tube adds no red of its own: below it there is only the red tube's tail, as much as as far above it.
    expect(added(45, 120)).toBeLessThanOrEqual(added(45, 94) + 4);
    // Between two lit windows, beside the white wall, in the bright twilight sky: nothing.
    for (const [x, y] of [
      [78, 74],
      [30, 140],
      [60, 68],
      [100, 64],
    ] as const)
      expect(px(after, x, y), `${x}, ${y}`).toEqual(px(before, x, y));
  });

  it('stay a soft glow at 100 around a large blown window, and scale with the slider', () => {
    const before = render(night, defaultRecipe());
    const full = render(night, withFx({ halation: 100 }));
    const half = render(night, withFx({ halation: 50 }));
    // Just left of the blown shop window (from x 149).
    const at = (im: Uint8ClampedArray) => (px(im, 144, 125)[0] ?? 0) - (px(before, 144, 125)[0] ?? 0);
    expect(at(full)).toBeGreaterThan(30);
    expect(at(full)).toBeLessThan(130);
    expect(at(half)).toBeGreaterThan(0.3 * at(full));
    expect(at(half)).toBeLessThan(0.8 * at(full));
  });

  it('bloom leaves a plain area as it is and softens detail', () => {
    const grey = flat(64, 48, 90);
    expect(render(grey, withFx({ bloom: 80 }))).toEqual(render(grey, defaultRecipe()));
    const before = render(night, defaultRecipe());
    const after = render(night, withFx({ bloom: 60 }));
    // Just outside the shop window the dark facade picks up glow.
    const i = (Math.round(0.79 * 160) * 240 + Math.round(0.6 * 240)) * 4;
    expect((after[i + 1] ?? 0) - (before[i + 1] ?? 0)).toBeGreaterThan(5);
  });

  it('look the same on the proxy and at twice the size', () => {
    const small = nightImage(240, 160);
    const big = nightImage(480, 320);
    const r = withFx({ halation: 70, bloom: 40 });
    const a = render(small, r);
    const b = render(big, r);
    let diff = 0;
    let n = 0;
    for (let y = 0; y < 160; y += 4)
      for (let x = 0; x < 240; x += 4) {
        const i = (y * 240 + x) * 4;
        const j = ((2 * y + 1) * 480 + 2 * x + 1) * 4;
        for (let c = 0; c < 3; c++) diff += Math.abs((a[i + c] ?? 0) - (b[j + c] ?? 0));
        n += 3;
      }
    expect(diff / n).toBeLessThan(3);
  });
});
