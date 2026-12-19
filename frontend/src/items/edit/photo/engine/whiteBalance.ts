/**
 * @file whiteBalance.ts
 * @description Auto white balance and the eyedropper: the temperature and tint that make a colour neutral (the picture's average for Auto, the picked spot for the eyedropper), found by a coarse-to-fine search over the sliders.
 * Used by: the White balance section.
 */
import { mul3, SPACES, toOklab, whiteBalanceMatrix, type PictureSpace, type Vec3 } from './color';
import type { LinearImage } from './analysis';
import { decode } from './pixel';
import type { Rgba8 } from './cpuRender';

/** The temperature and tint (whole numbers, −100 to 100) that bring `c` closest to grey. */
export function neutralize(c: Vec3): { temp: number; tint: number } {
  const cost = (t: number, n: number) => {
    const [, a, b] = toOklab(mul3(whiteBalanceMatrix(t, n), c));
    return a * a + b * b;
  };
  let best = { temp: 0, tint: 0, cost: cost(0, 0) };
  for (const step of [10, 3, 1]) {
    const center = best;
    for (let t = center.temp - step * 5; t <= center.temp + step * 5; t += step) {
      for (let n = center.tint - step * 5; n <= center.tint + step * 5; n += step) {
        if (t < -100 || t > 100 || n < -100 || n > 100) continue;
        const k = cost(t, n);
        if (k < best.cost) best = { temp: t, tint: n, cost: k };
      }
    }
  }
  return { temp: best.temp, tint: best.tint };
}

/** Auto: neutral on the picture's average, leaving out near-black and clipped pixels (grey world). */
export function autoWhiteBalance(img: LinearImage): { temp: number; tint: number } {
  const sum: Vec3 = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < img.w * img.h; i++) {
    const r = img.data[i * 3] ?? 0;
    const g = img.data[i * 3 + 1] ?? 0;
    const b = img.data[i * 3 + 2] ?? 0;
    const mx = Math.max(r, g, b);
    if (mx < 0.01 || mx > 0.98) continue;
    sum[0] += r;
    sum[1] += g;
    sum[2] += b;
    n++;
  }
  if (n === 0) return { temp: 0, tint: 0 };
  return neutralize([sum[0] / n, sum[1] / n, sum[2] / n]);
}

/** The eyedropper: neutral on the 5 × 5 average around source pixel (x, y) of the proxy. */
export function pickWhiteBalance(src: Rgba8, x: number, y: number, space: PictureSpace = 'srgb'): { temp: number; tint: number } {
  const sum: Vec3 = [0, 0, 0];
  let n = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const px = Math.min(src.w - 1, Math.max(0, Math.round(x) + dx));
      const py = Math.min(src.h - 1, Math.max(0, Math.round(y) + dy));
      const i = (py * src.w + px) * 4;
      const c = decode(src.data[i] ?? 0, src.data[i + 1] ?? 0, src.data[i + 2] ?? 0, SPACES[space].toWork);
      sum[0] += c[0];
      sum[1] += c[1];
      sum[2] += c[2];
      n++;
    }
  }
  return neutralize([sum[0] / n, sum[1] / n, sum[2] / n]);
}
