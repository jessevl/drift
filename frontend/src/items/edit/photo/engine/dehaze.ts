/**
 * @file dehaze.ts
 * @description Dehaze by the dark-channel prior (He, Sun and Tang): on the analysis copy, the airlight is the colour of the haziest pixels, the transmission is one minus the dark channel of the picture over the airlight, and a guided filter on luminance refines it so it follows edges instead of blocks. Full-size renders sample the transmission map bilinearly like the other analysis maps, so tiles, the proxy and both renderers agree. A positive amount removes haze; a negative one adds atmosphere, more where the scene is already far.
 *
 * glsl.ts carries `dehazePixel` again in GLSL; change both together.
 * Used by: analysis.ts (the map), pixel.ts (developA).
 */
import { LUMA, type Vec3 } from './color';
import { guidedFilter, minFilter } from './filters';

export interface DehazeMap {
  /** Refined transmission per analysis pixel, 0 (all haze) to 1 (clear). */
  t: Float32Array;
  /** The airlight, linear Rec.2020. */
  air: Vec3;
}

/** The dark channel's window and the guided refinement's radius, as fractions of the long edge. */
const PATCH = 0.012;
const REFINE = 0.04;
const REFINE_EPS = 1e-3;
/** How much haze full strength removes (He et al. keep a little for depth). */
const OMEGA = 0.95;
/** The share of the darkest-channel pixels the airlight is taken from. */
const AIR_SHARE = 0.001;
/** The lowest transmission a dehaze divides by, so noise in dense haze is not blown up. */
export const T_MIN = 0.1;

/** The transmission map and airlight of an analysis picture (linear RGB, three floats per pixel, already white balanced). */
export function dehazeMap(data: ArrayLike<number>, w: number, h: number): DehazeMap {
  const n = w * h;
  const long = Math.max(w, h);
  const minC = new Float64Array(n);
  for (let i = 0; i < n; i++) minC[i] = Math.max(0, Math.min(data[i * 3] ?? 0, data[i * 3 + 1] ?? 0, data[i * 3 + 2] ?? 0));
  const patch = Math.max(1, Math.round(long * PATCH));
  const dark = minFilter(minC, w, h, patch);
  // Airlight: the mean colour of the pixels with the brightest dark channel.
  const order = Array.from({ length: n }, (_, i) => i).sort((p, q) => (dark[q] ?? 0) - (dark[p] ?? 0));
  const take = Math.max(1, Math.round(n * AIR_SHARE));
  const sum = [0, 0, 0];
  for (let k = 0; k < take; k++) {
    const i = order[k] ?? 0;
    for (let c = 0; c < 3; c++) sum[c] = (sum[c] ?? 0) + (data[i * 3 + c] ?? 0) / take;
  }
  const air: Vec3 = [Math.max(0.05, sum[0] ?? 0), Math.max(0.05, sum[1] ?? 0), Math.max(0.05, sum[2] ?? 0)];
  const norm = new Float64Array(n);
  for (let i = 0; i < n; i++) norm[i] = Math.max(0, Math.min((data[i * 3] ?? 0) / air[0], (data[i * 3 + 1] ?? 0) / air[1], (data[i * 3 + 2] ?? 0) / air[2]));
  const rough = minFilter(norm, w, h, patch).map((d) => 1 - OMEGA * d);
  const guide = new Float64Array(n);
  for (let i = 0; i < n; i++) guide[i] = LUMA[0] * (data[i * 3] ?? 0) + LUMA[1] * (data[i * 3 + 1] ?? 0) + LUMA[2] * (data[i * 3 + 2] ?? 0);
  const refined = guidedFilter(guide, rough, w, h, Math.max(1, Math.round(long * REFINE)), REFINE_EPS);
  return { t: Float32Array.from(refined, (v) => Math.min(1, Math.max(0, v))), air };
}

/**
 * Dehaze of one pixel at strength `amount` (−1 to 1), where the map reads transmission `t`. Removing haze recovers the
 * scene radiance J = (I − A) / t + A at a transmission eased towards 1 by the amount; adding it mixes towards the airlight.
 */
export function dehazePixel(c: Vec3, t: number, air: Vec3, amount: number): Vec3 {
  if (amount > 0) {
    const ta = Math.max(T_MIN, 1 - amount * (1 - t));
    return [Math.max(0, (c[0] - air[0]) / ta + air[0]), Math.max(0, (c[1] - air[1]) / ta + air[1]), Math.max(0, (c[2] - air[2]) / ta + air[2])];
  }
  const k = -amount * (0.35 + 0.4 * (1 - t));
  return [c[0] + (air[0] - c[0]) * k, c[1] + (air[1] - c[1]) * k, c[2] + (air[2] - c[2]) * k];
}
