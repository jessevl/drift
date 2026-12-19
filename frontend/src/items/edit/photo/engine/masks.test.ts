/**
 * @file masks.test.ts
 * @description The local adjustment stack: each component's shape (linear and radial gradients, brush coverage, luminance and colour ranges), add, subtract, intersect and invert, the mask's amount and adjustments, the overlay, the brush rasteriser (flow, erase, the same shape at any resolution) and stroke simplification.
 */
import { describe, expect, it } from 'vitest';
import { rasterizeBrushes } from './brush';
import type { Vec3 } from './color';
import { newComponent, newMask, readMasks, simplifyStroke, type Mask, type MaskComponent } from './local';
import { localStage, maskTable, maskWeight, OVERLAY } from './masks';
import { logLuma, oklab } from './pixel';

const W = 200;
const H = 100;
const grey: Vec3 = [0.18, 0.18, 0.18];
const none: (layer: number) => number = () => 0;

function mask(components: MaskComponent[], patch: Partial<Mask> = {}): Mask {
  return { ...newMask('linear', []), components, ...patch };
}

/** The weight of the only mask at source pixel (x, y) of a W × H picture. */
function weight(m: Mask, x: number, y: number, c: Vec3 = grey, brush: (layer: number) => number = none): number {
  const t = maskTable([m], W, H);
  return maskWeight(t.data, 0, x, y, oklab(c), brush);
}

describe('mask components', () => {
  it('fades a linear gradient from its start to its end', () => {
    const m = mask([{ ...newComponent('linear'), x1: 0.5, y1: 0.2, x2: 0.5, y2: 0.6 }]);
    expect(weight(m, 100, 5)).toBeCloseTo(1, 6);
    expect(weight(m, 100, 40)).toBeCloseTo(0.5, 6);
    expect(weight(m, 100, 90)).toBeCloseTo(0, 6);
  });

  it('is full inside a radial gradient and nothing outside it, turned by its angle', () => {
    const c = { ...newComponent('radial'), cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.05, angle: 90, feather: 20 };
    const m = mask([c]);
    // rx is 40 px along the turned axis (vertical), ry 10 px across it.
    expect(weight(m, 100, 50)).toBeCloseTo(1, 6);
    expect(weight(m, 100, 80)).toBeCloseTo(1, 6);
    expect(weight(m, 130, 50)).toBeCloseTo(0, 6);
  });

  it('selects a luminance range with soft edges', () => {
    const m = mask([{ ...newComponent('luminance'), lo: 40, hi: 70, smooth: 10 }]);
    expect(weight(m, 0, 0, [0.18, 0.18, 0.18])).toBeCloseTo(1, 6); // OkLab L ≈ 0.56
    expect(weight(m, 0, 0, [0.005, 0.005, 0.005])).toBe(0);
    expect(weight(m, 0, 0, [0.9, 0.9, 0.9])).toBe(0);
  });

  it('selects a colour range around the picked colour', () => {
    const red: Vec3 = [0.4, 0.05, 0.03];
    const [l, a, b] = oklab(red);
    const m = mask([{ ...newComponent('color'), l, a, b, range: 30 }]);
    expect(weight(m, 0, 0, red)).toBeCloseTo(1, 6);
    expect(weight(m, 0, 0, [0.03, 0.1, 0.4])).toBe(0);
  });

  it('combines components by add, subtract and intersect, and inverts', () => {
    const left = { ...newComponent('linear'), x1: 0.4, y1: 0.5, x2: 0.6, y2: 0.5 };
    const top = { ...newComponent('linear'), x1: 0.5, y1: 0.4, x2: 0.5, y2: 0.6 };
    const at = (m: Mask) => [weight(m, 10, 10), weight(m, 190, 10), weight(m, 10, 90), weight(m, 190, 90)].map((v) => Math.round(v));
    expect(at(mask([left, { ...top, op: 'add' }]))).toEqual([1, 1, 1, 0]);
    expect(at(mask([left, { ...top, op: 'subtract' }]))).toEqual([0, 0, 1, 0]);
    expect(at(mask([left, { ...top, op: 'intersect' }]))).toEqual([1, 0, 0, 0]);
    expect(at(mask([left, { ...top, op: 'intersect', invert: true }]))).toEqual([0, 0, 1, 0]);
    expect(at(mask([left], { invert: true }))).toEqual([0, 1, 0, 1]);
  });

  it('scales by the amount', () => {
    const m = mask([{ ...newComponent('linear'), x1: 0.5, y1: 0.5, x2: 0.5, y2: 0.9 }], { amount: 40 });
    expect(weight(m, 100, 10)).toBeCloseTo(0.4, 6);
  });

  it('reads a brush layer through the table', () => {
    const m = mask([{ ...newComponent('brush'), strokes: [] }]);
    expect(weight(m, 0, 0, grey, (layer) => (layer === 0 ? 0.75 : 0))).toBeCloseTo(0.75, 6);
  });
});

describe('localStage', () => {
  // A gradient that starts below the picture: full strength on every pixel.
  const everywhere = { ...newComponent('linear'), x1: 0, y1: 1.5, x2: 0, y2: 2 };
  const run = (m: Mask, c: Vec3 = grey, overlay = -1) => {
    const l = logLuma(c);
    return localStage(c, l, 1, 0, 1, 0, 50, 50, maskTable([m], W, H), none, overlay);
  };

  it('changes nothing for a mask with no adjustments', () => {
    const out = run(mask([everywhere]));
    for (let i = 0; i < 3; i++) expect(out[i]).toBeCloseTo(grey[i] ?? 0, 9);
  });

  it('applies exposure where the mask is, in stops', () => {
    const m = mask([everywhere]);
    m.adjust.exposure = 1;
    const out = run(m);
    expect(out[1]).toBeCloseTo(0.36, 6);
    m.amount = 50;
    expect(run(m)[1]).toBeCloseTo(0.18 * Math.SQRT2, 6);
  });

  it('warms with temperature and greys with saturation −100', () => {
    const warm = mask([everywhere]);
    warm.adjust.temp = 50;
    const w = run(warm);
    expect(w[0] - w[2]).toBeGreaterThan(0.01);
    const grey2 = mask([everywhere]);
    grey2.adjust.saturation = -100;
    const g = oklab(run(grey2, [0.4, 0.1, 0.05]));
    expect(Math.hypot(g[1], g[2])).toBeLessThan(1e-6);
  });

  it('paints the overlay only on the mask it shows', () => {
    const m = mask([everywhere]);
    const shown = run(m, grey, 0);
    expect(shown[0]).toBeGreaterThan(grey[0] + 0.1);
    expect(shown[0]).toBeLessThan(OVERLAY[0] + 1e-9);
    expect(run(m, grey, 3)).toEqual(run(m));
  });
});

describe('brush', () => {
  const stroke = (patch: object = {}) => ({ erase: false, size: 0.05, feather: 0, flow: 100, points: [[0.2, 0.5], [0.8, 0.5]] as [number, number][], ...patch });
  const raster = (masks: Mask[], w = W, h = H) => rasterizeBrushes(masks, { x: 0, y: 0, w, h }, w, h);
  const at = (p: ReturnType<typeof raster>, x: number, y: number, w = W) => p?.planes[0][(y * w + x) * 4] ?? -1;

  it('covers the path of a stroke and nothing far from it', () => {
    const p = raster([mask([{ ...newComponent('brush'), strokes: [stroke()] }])]);
    expect(at(p, 100, 50)).toBe(255);
    expect(at(p, 100, 5)).toBe(0);
    expect(at(p, 10, 50)).toBe(0);
  });

  it('adds flow stroke by stroke and takes it away with the eraser', () => {
    const half = stroke({ flow: 50 });
    expect(at(raster([mask([{ ...newComponent('brush'), strokes: [half] }])]), 100, 50)).toBe(128);
    expect(at(raster([mask([{ ...newComponent('brush'), strokes: [half, half] }])]), 100, 50)).toBe(191);
    expect(at(raster([mask([{ ...newComponent('brush'), strokes: [stroke(), stroke({ erase: true, flow: 50 })] }])]), 100, 50)).toBe(128);
  });

  it('draws the same shape at any resolution', () => {
    const masks = [mask([{ ...newComponent('brush'), strokes: [stroke({ feather: 60 })] }])];
    const small = raster(masks);
    const big = raster(masks, W * 4, H * 4);
    for (const [x, y] of [
      [100, 50],
      [100, 47],
      [42, 50],
      [160, 53],
    ] as const) {
      expect(Math.abs(at(small, x, y) - at(big, x * 4 + 2, y * 4 + 2, W * 4))).toBeLessThanOrEqual(12);
    }
  });

  it('gives every brush component its own layer, and none when there is no brush', () => {
    const p = raster([mask([{ ...newComponent('brush'), strokes: [stroke()] }]), mask([{ ...newComponent('brush'), strokes: [stroke({ points: [[0.5, 0.1]] })] }])]);
    expect(p?.planes[0][(50 * W + 100) * 4 + 1]).toBe(0);
    expect(p?.planes[0][(10 * W + 100) * 4 + 1]).toBe(255);
    expect(raster([mask([everywhereLinear()])])).toBeNull();
  });
});

function everywhereLinear(): MaskComponent {
  return newComponent('linear');
}

describe('reading masks and strokes', () => {
  it('drops unknown kinds, clamps numbers and keeps a valid mask as it is', () => {
    const good = newMask('radial', []);
    good.adjust.exposure = 9;
    const read = readMasks([good, { components: [{ kind: 'sky' }] }, 'junk']);
    expect(read).toHaveLength(1);
    expect(read[0]?.adjust.exposure).toBe(4);
    expect(readMasks(JSON.parse(JSON.stringify(read)))).toEqual(read);
  });

  it('simplifies a stroke to the points that matter, rounded', () => {
    const line = Array.from({ length: 50 }, (_, i): [number, number] => [0.1 + i * 0.01, 0.5]);
    const corner: [number, number][] = [...line, [0.6, 0.6], [0.6, 0.7]];
    expect(simplifyStroke(line, 0.001, 2)).toEqual([
      [0.1, 0.5],
      [0.59, 0.5],
    ]);
    const kept = simplifyStroke(corner, 0.001, 2);
    expect(kept).toContainEqual([0.6, 0.7]);
    expect(kept.length).toBeLessThan(6);
  });
});
