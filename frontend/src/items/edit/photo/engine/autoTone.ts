/**
 * @file autoTone.ts
 * @description Auto tone: the six Light sliders read off the photo's luminance histogram (from the analysis copy, white balanced). Exposure brings the log-average to middle grey; highlights and whites pull in or stretch the top percentile; shadows lift a crushed low end and blacks deepen a washed-out one; contrast widens a flat range and calms a harsh one. Every slider moves only as far as the histogram asks, so a well-exposed photo barely changes.
 * Used by: the Light section's Auto button.
 */
import type { LinearImage } from './analysis';
import { luma, mul3, whiteBalanceMatrix } from './color';
import type { Recipe } from './recipe';

/** The share of pixels below which a percentile is read, low and high. */
const LOW = 0.01;
const HIGH = 0.995;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The luminance percentile p (0 to 1) of a sorted list. */
const at = (sorted: Float64Array, p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))] ?? 0;

export function autoTone(img: LinearImage, color: Recipe['color']): Recipe['light'] {
  const wb = whiteBalanceMatrix(color.temp, color.tint);
  const n = img.w * img.h;
  const Y = new Float64Array(n);
  for (let i = 0; i < n; i++) Y[i] = Math.max(1e-5, luma(mul3(wb, [img.data[i * 3] ?? 0, img.data[i * 3 + 1] ?? 0, img.data[i * 3 + 2] ?? 0])));
  Y.sort();
  let logSum = 0;
  for (let i = 0; i < n; i++) logSum += Math.log2(Y[i] ?? 1e-5);
  const logMean = n > 0 ? logSum / n : Math.log2(0.18);
  // Aim the log-average a little under middle grey: most photos have a bright minority (sky, lamps).
  const exposure = clamp(Math.round(((Math.log2(0.15) - logMean) * 0.8) / 0.05) * 0.05, -3, 3);
  const gain = Math.pow(2, exposure);
  const lo = at(Y, LOW) * gain;
  const hi = at(Y, HIGH) * gain;
  const p5 = at(Y, 0.05) * gain;
  const p95 = at(Y, 0.95) * gain;
  const highlights = hi > 0.85 ? -clamp((Math.log2(hi) - Math.log2(0.85)) * 45, 0, 70) : 0;
  const whites = hi < 0.6 ? clamp((Math.log2(0.8) - Math.log2(hi)) * 30, 0, 40) : 0;
  const shadows = p5 < 0.015 ? clamp((Math.log2(0.015) - Math.log2(Math.max(p5, 1e-4))) * 12, 0, 50) : 0;
  const blacks = lo > 0.008 ? -clamp((Math.log2(lo) - Math.log2(0.008)) * 10, 0, 30) : 0;
  const spread = Math.log2(Math.max(p95, 1e-4)) - Math.log2(Math.max(p5, 1e-4));
  const contrast = clamp((6.5 - spread) * 6, -25, 30);
  const r = (v: number) => Math.round(v) + 0;
  return { exposure: Number(exposure.toFixed(2)), contrast: r(contrast), highlights: r(highlights), shadows: r(shadows), whites: r(whites), blacks: r(blacks) };
}
