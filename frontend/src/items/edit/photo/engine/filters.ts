/**
 * @file filters.ts
 * @description The CPU filters behind the analysis maps: a box mean, a window minimum and the guided filter, all on float64 planes with borders clamped.
 * Used by: analysis.ts (tone and clarity bases, halation), dehaze.ts (dark channel, refinement).
 */

/** Mean over a (2r+1)² window, normalised by the pixels inside the image at the borders. */
export function boxMean(src: Float64Array, w: number, h: number, r: number): Float64Array {
  const tmp = new Float64Array(w * h);
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      for (let k = x0; k <= x1; k++) s += src[y * w + k] ?? 0;
      tmp[y * w + x] = s / (x1 - x0 + 1);
    }
  }
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      let s = 0;
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h - 1, y + r);
      for (let k = y0; k <= y1; k++) s += tmp[k * w + x] ?? 0;
      out[y * w + x] = s / (y1 - y0 + 1);
    }
  }
  return out;
}

/** Minimum over a (2r+1)² window (separable, clamped at the borders). */
export function minFilter(src: Float64Array, w: number, h: number, r: number): Float64Array {
  const tmp = new Float64Array(w * h);
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = Infinity;
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) m = Math.min(m, src[y * w + k] ?? 0);
      tmp[y * w + x] = m;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let m = Infinity;
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) m = Math.min(m, tmp[k * w + x] ?? 0);
      out[y * w + x] = m;
    }
  return out;
}

/** The guided filter of `p` steered by `guide` (He, Sun and Tang 2010), radius r, regularisation eps. */
export function guidedFilter(guide: Float64Array, p: Float64Array, w: number, h: number, r: number, eps: number): Float64Array {
  const mI = boxMean(guide, w, h, r);
  const mP = boxMean(p, w, h, r);
  const mIP = boxMean(
    guide.map((v, i) => v * (p[i] ?? 0)),
    w,
    h,
    r,
  );
  const mII = boxMean(
    guide.map((v) => v * v),
    w,
    h,
    r,
  );
  const a = new Float64Array(w * h);
  const b = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const cov = (mIP[i] ?? 0) - (mI[i] ?? 0) * (mP[i] ?? 0);
    const variance = (mII[i] ?? 0) - (mI[i] ?? 0) * (mI[i] ?? 0);
    a[i] = cov / (variance + eps);
    b[i] = (mP[i] ?? 0) - (a[i] ?? 0) * (mI[i] ?? 0);
  }
  const ma = boxMean(a, w, h, r);
  const mb = boxMean(b, w, h, r);
  return guide.map((v, i) => (ma[i] ?? 0) * v + (mb[i] ?? 0));
}

