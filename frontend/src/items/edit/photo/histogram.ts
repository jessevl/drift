/**
 * @file histogram.ts
 * @description The editor's histogram: red, green, blue and luma counts in 64 bins, read from a small copy of the rendered proxy, and the SVG paths that draw them.
 * Used by: usePreview, the Histogram component.
 */

export const BINS = 64;

export interface Histogram {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
}

/** Counts of an RGBA buffer. */
export function histogramFromPixels(data: ArrayLike<number>): Histogram {
  const h: Histogram = { r: new Uint32Array(BINS), g: new Uint32Array(BINS), b: new Uint32Array(BINS), luma: new Uint32Array(BINS) };
  const bin = (v: number) => Math.min(BINS - 1, Math.floor((v / 256) * BINS));
  for (let i = 0; i + 3 < data.length; i += 4) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    h.r[bin(r)] = (h.r[bin(r)] ?? 0) + 1;
    h.g[bin(g)] = (h.g[bin(g)] ?? 0) + 1;
    h.b[bin(b)] = (h.b[bin(b)] ?? 0) + 1;
    const l = bin(0.2126 * r + 0.7152 * g + 0.0722 * b);
    h.luma[l] = (h.luma[l] ?? 0) + 1;
  }
  return h;
}

/** The histogram of what a canvas shows, from a copy at most 160 pixels wide. */
export function histogramOf(canvas: HTMLCanvasElement): Histogram | null {
  if (canvas.width === 0 || canvas.height === 0) return null;
  const w = Math.min(160, canvas.width);
  const h = Math.max(1, Math.round((canvas.height * w) / canvas.width));
  const small = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = small.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(canvas, 0, 0, w, h);
  return histogramFromPixels(ctx.getImageData(0, 0, w, h).data);
}

/** An area path of one channel in a width × height box, scaled to the tallest bin of all channels (square-root scale, so small counts stay visible). */
export function histogramPath(counts: Uint32Array, peak: number, width: number, height: number): string {
  const step = width / (BINS - 1);
  const top = Math.sqrt(Math.max(1, peak));
  const points = Array.from(counts, (c, i) => `${(i * step).toFixed(1)} ${(height - (Math.sqrt(c) / top) * height).toFixed(1)}`);
  return `M0 ${height} L${points.join(' L')} L${width} ${height} Z`;
}

/** The share of pixels at the ends (clipped shadows and highlights), for the histogram's description. */
export function clippedShare(h: Histogram): { low: number; high: number } {
  const total = h.luma.reduce((s, v) => s + v, 0) || 1;
  return { low: (h.luma[0] ?? 0) / total, high: (h.luma[BINS - 1] ?? 0) / total };
}
