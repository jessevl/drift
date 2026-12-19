/**
 * @file whiteBalance.test.ts
 * @description Auto white balance and the eyedropper: a grey stays at zero, a warm cast is answered with a cooler setting, a green cast with magenta, and the result does neutralise the colour.
 */
import { describe, expect, it } from 'vitest';
import { mul3, toOklab, whiteBalanceMatrix, type Vec3 } from './color';
import { autoWhiteBalance, neutralize, pickWhiteBalance } from './whiteBalance';

const chroma = (c: Vec3) => Math.hypot(toOklab(c)[1], toOklab(c)[2]);

describe('white balance', () => {
  it('leaves a grey alone', () => {
    expect(neutralize([0.2, 0.2, 0.2])).toEqual({ temp: 0, tint: 0 });
  });

  it('cools a warm cast and turns a green cast magenta', () => {
    const warm: Vec3 = [0.24, 0.2, 0.16];
    const fix = neutralize(warm);
    expect(fix.temp).toBeLessThan(0);
    expect(chroma(mul3(whiteBalanceMatrix(fix.temp, fix.tint), warm))).toBeLessThan(chroma(warm) / 4);
    expect(neutralize([0.18, 0.24, 0.18]).tint).toBeGreaterThan(0);
  });

  it('averages the picture for Auto and a spot for the eyedropper', () => {
    const data = new Float32Array(4 * 3).fill(0.2);
    data[0] = 0.3; // one warm pixel among greys pulls the average warm
    expect(autoWhiteBalance({ w: 2, h: 2, data }).temp).toBeLessThan(0);
    const px = new Uint8ClampedArray(9 * 9 * 4).fill(128);
    expect(pickWhiteBalance({ w: 9, h: 9, data: px }, 4, 4)).toEqual({ temp: 0, tint: 0 });
  });
});
