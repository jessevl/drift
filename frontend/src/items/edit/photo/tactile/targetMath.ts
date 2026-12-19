/**
 * @file targetMath.ts
 * @description The targeted adjustment (Lightroom's targeted adjustment tool, Snapseed's drag on the photo): which mixer bands the colour under the pointer belongs to, and the recipe a vertical drag makes from it. The pixel is read from the screen proxy (a 3 × 3 average), with the white balance applied, as OkLab; its hue is shared between its two nearest bands with the same weights the mixer renders with, so dragging on an orange that leans red moves Orange most and Red a little. A grey pixel has no hue and moves nothing. In black and white the drag moves the B&W mixer instead. It writes only the existing mixer and B&W fields.
 * Used by: TargetOverlay.
 */
import { mul3, SPACES, whiteBalanceMatrix, type PictureSpace, type Vec3 } from '../engine/color';
import type { Rgba8 } from '../engine/cpuRender';
import { frameOf, mapPoint } from '../engine/geometry';
import { bandWeight, decode, oklab } from '../engine/pixel';
import { BANDS, type Band, type Recipe } from '../engine/recipe';

/** Below this OkLab chroma a pixel counts as grey: its hue means nothing. */
export const MIN_CHROMA = 0.025;
/** Mixer units per pixel of vertical drag (200 px moves a band from 0 to 100). */
export const UNITS_PER_PX = 0.5;
/** Bands with less weight than this are left alone. */
const MIN_WEIGHT = 0.02;

export type TargetProp = 'h' | 's' | 'l';

export interface PixelColor {
  hue: number;
  chroma: number;
}

/** The OkLCh hue and chroma of the 3 × 3 average around proxy pixel (x, y), white balanced as the recipe says. */
export function colorAt(src: Rgba8, x: number, y: number, space: PictureSpace, temp: number, tint: number): PixelColor {
  const sum: Vec3 = [0, 0, 0];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const px = Math.min(src.w - 1, Math.max(0, Math.round(x) + dx));
      const py = Math.min(src.h - 1, Math.max(0, Math.round(y) + dy));
      const i = (py * src.w + px) * 4;
      const c = decode(src.data[i] ?? 0, src.data[i + 1] ?? 0, src.data[i + 2] ?? 0, SPACES[space].toWork);
      sum[0] += c[0] / 9;
      sum[1] += c[1] / 9;
      sum[2] += c[2] / 9;
    }
  }
  const [, a, b] = oklab(mul3(whiteBalanceMatrix(temp, tint), sum));
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return { hue: h < 0 ? h + 360 : h, chroma: Math.hypot(a, b) };
}

/** The proxy pixel under a point of the shown picture, given as fractions (0 to 1) of its width and height. */
export function proxyPoint(recipe: Recipe, src: Pick<Rgba8, 'w' | 'h'>, fx: number, fy: number): [number, number] {
  const frame = frameOf(recipe.geometry, src.w, src.h);
  const [sx, sy] = mapPoint(frame, fx * frame.outW, fy * frame.outH);
  return [sx - 0.5, sy - 0.5];
}

/** Each band's share of a colour (the eight sum to 1), all zero for a grey. */
export function bandWeights(color: PixelColor): number[] {
  if (color.chroma < MIN_CHROMA) return BANDS.map(() => 0);
  return BANDS.map((_, i) => bandWeight(color.hue, i));
}

/** The band with the largest share, or null for a grey. */
export function dominantBand(weights: number[]): Band | null {
  let best = -1;
  let at = -1;
  weights.forEach((w, i) => {
    if (w > best) {
      best = w;
      at = i;
    }
  });
  return best >= MIN_WEIGHT ? (BANDS[at] ?? null) : null;
}

const clamp100 = (v: number) => Math.round(Math.min(100, Math.max(-100, v)));

/**
 * The recipe after a drag of `dy` pixels (up is negative, and raises the value) that started on a colour with these
 * weights, from the recipe as it was when the drag began, so the result never drifts however long the drag.
 */
export function targetedRecipe(start: Recipe, weights: number[], prop: TargetProp, dy: number): Recipe {
  const delta = -dy * UNITS_PER_PX;
  if (start.profile === 'mono') {
    const bw = { ...start.bw };
    BANDS.forEach((b, i) => {
      const w = weights[i] ?? 0;
      if (w >= MIN_WEIGHT) bw[b] = clamp100(start.bw[b] + delta * w);
    });
    return { ...start, bw };
  }
  const mixer = { ...start.mixer };
  BANDS.forEach((b, i) => {
    const w = weights[i] ?? 0;
    if (w >= MIN_WEIGHT) mixer[b] = { ...start.mixer[b], [prop]: clamp100(start.mixer[b][prop] + delta * w) };
  });
  return { ...start, mixer };
}

/** The targeted adjustment as the editor holds it: on or off, what a drag changes, and the band the mixer shows. */
export interface TargetState {
  on: boolean;
  prop: TargetProp;
  band: Band;
}

export const TARGET_OFF: TargetState = { on: false, prop: 's', band: 'orange' };
