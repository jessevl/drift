/**
 * @file color.test.ts
 * @description The working-space colour math: matrix round trips, OkLab of white and greys, the sRGB transfer, and the white balance (identity at zero, warmer with temperature, magenta with tint, white kept white in luminance); Display P3 pixels go through the working space and come out as they went in, including colours sRGB cannot hold.
 */
import { describe, expect, it } from 'vitest';
import { decode, encode } from './pixel';
import { fromOklab, linearToSrgb, luma, M2020_TO_709, M709_TO_2020, matMul, mul3, SPACES, srgbToLinear, toOklab, toOklch, whiteBalanceMatrix } from './color';

describe('color', () => {
  it('round-trips Rec.709 and Rec.2020', () => {
    const id = matMul(M2020_TO_709, M709_TO_2020);
    id.forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0, 0, 1, 0, 0, 0, 1][i] ?? 0, 5));
  });

  it('puts white at L 1 and greys at zero chroma in OkLab', () => {
    const [L, a, b] = toOklab([1, 1, 1]);
    expect(L).toBeCloseTo(1, 3);
    expect(Math.hypot(a, b)).toBeLessThan(1e-3);
    expect(toOklch([0.18, 0.18, 0.18])[1]).toBeLessThan(1e-3);
    const back = fromOklab(toOklab([0.3, 0.5, 0.1]));
    expect(back[0]).toBeCloseTo(0.3, 6);
    expect(back[2]).toBeCloseTo(0.1, 6);
  });

  it('inverts the sRGB transfer', () => {
    for (const v of [0, 0.002, 0.04, 0.5, 1]) expect(linearToSrgb(srgbToLinear(v))).toBeCloseTo(v, 9);
  });

  it('balances white: identity at zero, warmer with temperature, magenta with tint', () => {
    expect(whiteBalanceMatrix(0, 0)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    const warm = mul3(whiteBalanceMatrix(50, 0), [0.5, 0.5, 0.5]);
    expect(warm[0]).toBeGreaterThan(warm[2]);
    const magenta = mul3(whiteBalanceMatrix(0, 50), [0.5, 0.5, 0.5]);
    expect(magenta[1]).toBeLessThan(magenta[0]);
    expect(luma(mul3(whiteBalanceMatrix(-40, 30), [1, 1, 1]))).toBeCloseTo(1, 2);
  });
});

describe('picture spaces', () => {
  it('keeps Display P3 pixels, even ones outside sRGB', () => {
    const p3 = SPACES['display-p3'];
    for (const px of [
      [0, 255, 0],
      [255, 40, 20],
      [128, 128, 128],
      [12, 200, 240],
    ]) {
      const [r = 0, g = 0, b = 0] = px;
      const back = encode(decode(r, g, b, p3.toWork), 0, 0, false, p3);
      for (let k = 0; k < 3; k++) expect(Math.abs((back[k] ?? 0) - (px[k] ?? 0))).toBeLessThanOrEqual(1);
    }
    // The same pure P3 green saved as sRGB loses chroma: it is outside sRGB.
    const green = decode(0, 255, 0, p3.toWork);
    const [r = 0, g = 0, b = 0] = encode(green, 0, 0, false);
    expect(toOklch(decode(r, g, b))[1]).toBeLessThan(toOklch(green)[1] - 0.03);
  });

  it('has P3 luminance weights that sum to one', () => {
    expect(SPACES['display-p3'].luma.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 4);
  });
});
