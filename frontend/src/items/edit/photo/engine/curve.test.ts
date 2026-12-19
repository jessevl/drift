/**
 * @file curve.test.ts
 * @description The tone curve: monotone interpolation never overshoots, parametric regions keep the ends fixed, and the lookup table never decreases.
 */
import { describe, expect, it } from 'vitest';
import { buildCurveLut, LUT_SIZE, monotoneCurve, parametric } from './curve';
import { defaultRecipe } from './recipe';

describe('curve', () => {
  it('passes through the points without overshooting', () => {
    const f = monotoneCurve([
      [0, 0],
      [0.2, 0.5],
      [0.25, 0.52],
      [1, 1],
    ]);
    expect(f(0.2)).toBeCloseTo(0.5, 9);
    let last = -1;
    for (let x = 0; x <= 1; x += 0.001) {
      const y = f(x);
      expect(y).toBeGreaterThanOrEqual(last - 1e-12);
      expect(y).toBeLessThanOrEqual(1);
      last = y;
    }
  });

  it('keeps the ends of the parametric curve', () => {
    expect(parametric(0, [1, 1, -1, -1])).toBe(0);
    expect(parametric(1, [1, 1, -1, -1])).toBe(1);
    expect(parametric(0.375, [0, 1, 0, 0])).toBeGreaterThan(0.375);
  });

  it('builds a non-decreasing table', () => {
    const c = defaultRecipe().curve;
    c.shadows = 100;
    c.darks = -100;
    c.r = [
      [0, 0.1],
      [1, 0.9],
    ];
    const lut = buildCurveLut(c);
    for (let i = 1; i < LUT_SIZE; i++) expect(lut[i * 4] ?? 0).toBeGreaterThanOrEqual(lut[(i - 1) * 4] ?? 0);
    expect(lut[0]).toBeCloseTo(0.1, 5);
  });
});
