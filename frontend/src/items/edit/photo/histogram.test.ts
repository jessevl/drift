/**
 * @file histogram.test.ts
 * @description Histogram counts and paths: bins per channel, luma weights, and a closed path in the box.
 */
import { describe, expect, it } from 'vitest';
import { BINS, clippedShare, histogramFromPixels, histogramPath } from './histogram';

describe('histogram', () => {
  it('counts each channel and the luma', () => {
    const h = histogramFromPixels([255, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
    expect(h.r[BINS - 1]).toBe(2);
    expect(h.g[0]).toBe(2);
    expect(h.luma[0]).toBe(1);
    expect(h.luma[BINS - 1]).toBe(1);
    expect(clippedShare(h)).toEqual({ low: 1 / 3, high: 1 / 3 });
  });

  it('draws a closed area inside the box', () => {
    const counts = new Uint32Array(BINS).fill(4);
    const d = histogramPath(counts, 16, 300, 90);
    expect(d.startsWith('M0 90')).toBe(true);
    expect(d.endsWith('L300 90 Z')).toBe(true);
    expect(d).toContain(' 45.0');
  });
});
