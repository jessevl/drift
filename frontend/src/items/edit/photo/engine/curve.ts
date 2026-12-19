/**
 * @file curve.ts
 * @description The tone curve: monotone cubic interpolation of the points (Fritsch–Carlson, so a curve never overshoots or reverses), the four parametric regions of the master curve, and the 4096-entry lookup table the passes read. The curve works on sRGB-encoded values, where a curve feels as people expect.
 * Used by: params.ts, the curve editor (to draw the curve).
 */
import type { Recipe } from './recipe';

export const LUT_SIZE = 4096;

/** A function through the points that stays monotone between them. Points are sorted by x and include both ends. */
export function monotoneCurve(points: readonly (readonly [number, number])[]): (x: number) => number {
  const pts = points.length >= 2 ? points : [[0, 0] as const, [1, 1] as const];
  const n = pts.length;
  const xs = Float64Array.from(pts, (p) => p[0]);
  const ys = Float64Array.from(pts, (p) => p[1]);
  const x = (i: number) => xs[i] ?? 0;
  const y = (i: number) => ys[i] ?? 0;
  const d = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) d[i] = (y(i + 1) - y(i)) / Math.max(1e-9, x(i + 1) - x(i));
  const slope = (i: number) => d[i] ?? 0;
  const m = new Float64Array(n);
  m[0] = slope(0);
  m[n - 1] = slope(n - 2);
  for (let i = 1; i < n - 1; i++) m[i] = slope(i - 1) * slope(i) <= 0 ? 0 : (slope(i - 1) + slope(i)) / 2;
  for (let i = 0; i < n - 1; i++) {
    const di = slope(i);
    if (di === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = (m[i] ?? 0) / di;
    const b = (m[i + 1] ?? 0) / di;
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * di;
      m[i + 1] = t * b * di;
    }
  }
  return (at: number) => {
    if (at <= x(0)) return y(0);
    if (at >= x(n - 1)) return y(n - 1);
    let i = 0;
    while (i < n - 2 && at > x(i + 1)) i++;
    const h = x(i + 1) - x(i);
    const t = (at - x(i)) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y(i) + (t3 - 2 * t2 + t) * h * (m[i] ?? 0) + (-2 * t3 + 3 * t2) * y(i + 1) + (t3 - t2) * h * (m[i + 1] ?? 0);
  };
}

export function isIdentityCurve(points: readonly (readonly [number, number])[]): boolean {
  return points.every(([x, y]) => Math.abs(x - y) < 1e-6);
}

const REGION_CENTERS = [0.125, 0.375, 0.625, 0.875];

/** The parametric regions (shadows, darks, lights, highlights, −1 to 1) as a shift of the input; the ends stay fixed. */
export function parametric(x: number, regions: readonly number[]): number {
  let shift = 0;
  regions.forEach((amount, k) => {
    const t = Math.max(0, 1 - Math.abs(x - (REGION_CENTERS[k] ?? 0)) / 0.25);
    shift += amount * 0.1 * t * t * (3 - 2 * t);
  });
  return Math.min(1, Math.max(0, x + shift * 4 * x * (1 - x)));
}

/** The master curve (parametric regions, then points) followed by each channel's own curve, sampled LUT_SIZE times. */
export function buildCurveLut(curve: Recipe['curve']): Float32Array {
  const master = monotoneCurve(curve.rgb);
  const channels = [monotoneCurve(curve.r), monotoneCurve(curve.g), monotoneCurve(curve.b)];
  const regions = [curve.shadows, curve.darks, curve.lights, curve.highlights].map((v) => v / 100);
  const lut = new Float32Array(LUT_SIZE * 4);
  const last = [0, 0, 0];
  for (let i = 0; i < LUT_SIZE; i++) {
    const m = Math.min(1, Math.max(0, master(parametric(i / (LUT_SIZE - 1), regions))));
    channels.forEach((channel, c) => {
      // Running maximum: the table never decreases, whatever the regions do.
      const v = Math.max(last[c] ?? 0, Math.min(1, Math.max(0, channel(m))));
      last[c] = v;
      lut[i * 4 + c] = v;
    });
    lut[i * 4 + 3] = 1;
  }
  return lut;
}
