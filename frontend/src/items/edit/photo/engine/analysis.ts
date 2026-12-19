/**
 * @file analysis.ts
 * @description The low-resolution analysis behind the edge-aware passes. From a small copy of the photo (at most ANALYSIS_EDGE pixels), it computes the guided filter's coefficients on log luminance for the tone base and the clarity base, the halation map of a look that has it, and the dehaze transmission and airlight when dehaze is on. Full-size renders sample these maps bilinearly (the fast guided filter of He and Sun), so a 24 MP export, its tiles and the screen proxy all get the same result.
 *
 * The maps are computed on the CPU in both paths, so the GPU and the CPU reference read identical numbers.
 * Used by: cpuRender.ts, gpuRender.ts, the export worker.
 */
import { decode, developA, balance, logLuma } from './pixel';
import { LUMA, SPACES, type PictureSpace, type Vec3 } from './color';
import { dehazeMap } from './dehaze';
import type { Params } from './params';
import { boxMean } from './filters';

export const ANALYSIS_EDGE = 384;

/** Linear Rec.2020 RGB, three floats per pixel. */
export interface LinearImage {
  w: number;
  h: number;
  data: Float32Array;
}

export interface Maps {
  w: number;
  h: number;
  /** Per pixel: aT, bT (tone base) and aC, bC (clarity base). */
  coeffs: Float32Array;
  /** Per pixel: the halation glow (0 when the look has none). */
  halation: Float32Array;
  /** Per pixel: the dehaze transmission (1 when dehaze is off), and the airlight. */
  dehaze: Float32Array;
  air: Vec3;
}

/** The analysis copy of an 8-bit RGBA picture: box-averaged in linear light down to ANALYSIS_EDGE on the long side. */
export function analysisImage(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, space: PictureSpace = 'srgb'): LinearImage {
  const toWork = SPACES[space].toWork;
  const scale = Math.min(1, ANALYSIS_EDGE / Math.max(w, h));
  const ow = Math.max(1, Math.round(w * scale));
  const oh = Math.max(1, Math.round(h * scale));
  const sum = new Float64Array(ow * oh * 3);
  const count = new Float64Array(ow * oh);
  for (let y = 0; y < h; y++) {
    const oy = Math.min(oh - 1, Math.floor((y * oh) / h));
    for (let x = 0; x < w; x++) {
      const ox = Math.min(ow - 1, Math.floor((x * ow) / w));
      const i = (y * w + x) * 4;
      const c = decode(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0, toWork);
      const o = oy * ow + ox;
      sum[o * 3] = (sum[o * 3] ?? 0) + c[0];
      sum[o * 3 + 1] = (sum[o * 3 + 1] ?? 0) + c[1];
      sum[o * 3 + 2] = (sum[o * 3 + 2] ?? 0) + c[2];
      count[o] = (count[o] ?? 0) + 1;
    }
  }
  const data = new Float32Array(ow * oh * 3);
  for (let o = 0; o < ow * oh; o++) {
    const n = Math.max(1, count[o] ?? 1);
    for (let c = 0; c < 3; c++) data[o * 3 + c] = (sum[o * 3 + c] ?? 0) / n;
  }
  return { w: ow, h: oh, data };
}

/** The guided filter's smoothed coefficients (a, b) of an image guided by itself: base = a·I + b. */
export function guidedCoefficients(I: Float64Array, w: number, h: number, r: number, eps: number): [Float64Array, Float64Array] {
  const mean = boxMean(I, w, h, r);
  const sq = boxMean(
    I.map((v) => v * v),
    w,
    h,
    r,
  );
  const a = new Float64Array(w * h);
  const b = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const m = mean[i] ?? 0;
    const variance = Math.max(0, (sq[i] ?? 0) - m * m);
    a[i] = variance / (variance + eps);
    b[i] = m - (a[i] ?? 0) * m;
  }
  return [boxMean(a, w, h, r), boxMean(b, w, h, r)];
}

/** Radii as fractions of the long edge, and the edge thresholds in squared stops. */
const TONE_RADIUS = 0.04;
const TONE_EPS = 0.25;
const CLARITY_RADIUS = 0.012;
const CLARITY_EPS = 0.04;
const HALATION_RADIUS = 0.015;

export function computeMaps(img: LinearImage, P: Params): Maps {
  const { w, h, data } = img;
  const n = w * h;
  const long = Math.max(w, h);
  const halation = new Float32Array(n);
  if (P.look?.halation) {
    const energy = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const c = balance([data[i * 3] ?? 0, data[i * 3 + 1] ?? 0, data[i * 3 + 2] ?? 0], P);
      energy[i] = Math.max(0, LUMA[0] * c[0] + LUMA[1] * c[1] + LUMA[2] * c[2] - P.look.halation.threshold);
    }
    // Three box passes approximate a Gaussian glow.
    const r = Math.max(1, Math.round(long * HALATION_RADIUS));
    const glow = boxMean(boxMean(boxMean(energy, w, h, r), w, h, r), w, h, r);
    for (let i = 0; i < n; i++) halation[i] = glow[i] ?? 0;
  }
  let dehaze: Float32Array = new Float32Array(n).fill(1);
  let air: Vec3 = [1, 1, 1];
  if (P.dehaze !== 0) {
    const balanced = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) balanced.set(balance([data[i * 3] ?? 0, data[i * 3 + 1] ?? 0, data[i * 3 + 2] ?? 0], P), i * 3);
    ({ t: dehaze, air } = dehazeMap(balanced, w, h));
  }
  const lPre = new Float64Array(n);
  for (let i = 0; i < n; i++) lPre[i] = logLuma(developA([data[i * 3] ?? 0, data[i * 3 + 1] ?? 0, data[i * 3 + 2] ?? 0], P, halation[i] ?? 0, dehaze[i] ?? 1, air));
  const [aT, bT] = guidedCoefficients(lPre, w, h, Math.max(1, Math.round(long * TONE_RADIUS)), TONE_EPS);
  const [aC, bC] = guidedCoefficients(lPre, w, h, Math.max(1, Math.round(long * CLARITY_RADIUS)), CLARITY_EPS);
  const coeffs = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    coeffs[i * 4] = aT[i] ?? 0;
    coeffs[i * 4 + 1] = bT[i] ?? 0;
    coeffs[i * 4 + 2] = aC[i] ?? 0;
    coeffs[i * 4 + 3] = bC[i] ?? 0;
  }
  return { w, h, coeffs, halation, dehaze, air };
}

/** Bilinear sample of a map with `stride` floats per texel at source pixel (sx, sy) of a srcW × srcH source; clamps at the edges. */
export function sampleMap(map: Float32Array, mw: number, mh: number, stride: number, channel: number, sx: number, sy: number, srcW: number, srcH: number): number {
  const fx = ((sx + 0.5) / srcW) * mw - 0.5;
  const fy = ((sy + 0.5) / srcH) * mh - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const at = (x: number, y: number) => map[(Math.min(mh - 1, Math.max(0, y)) * mw + Math.min(mw - 1, Math.max(0, x))) * stride + channel] ?? 0;
  const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
  const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
  return top * (1 - ty) + bottom * ty;
}
