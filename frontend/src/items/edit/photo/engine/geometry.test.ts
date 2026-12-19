/**
 * @file geometry.test.ts
 * @description Crop and straighten geometry: quarter turns and flips map output corners to the right source corners, a straightened crop never shows empty corners, and ratio-locked corner drags keep their aspect.
 */
import { describe, expect, it } from 'vitest';
import { applyAspect, cropFits, fitCrop, frameOf, frameScale, largestCrop, mapPoint, moveCrop, resizeCrop, unmapPoint } from './geometry';
import { defaultRecipe } from './recipe';

const geo = () => defaultRecipe().geometry;

describe('geometry', () => {
  it('maps the output top-left to the right source corner for each quarter turn and flip', () => {
    const cases: [number, boolean, [number, number]][] = [
      [0, false, [0, 0]],
      [90, false, [0, 60]],
      [180, false, [100, 60]],
      [270, false, [100, 0]],
      [0, true, [100, 0]],
    ];
    for (const [rotate, flipH, corner] of cases) {
      const f = frameOf({ ...geo(), rotate, flipH }, 100, 60);
      const [x, y] = mapPoint(f, 0, 0);
      expect(x).toBeCloseTo(corner[0], 6);
      expect(y).toBeCloseTo(corner[1], 6);
    }
    expect(frameOf({ ...geo(), rotate: 90 }, 100, 60)).toMatchObject({ outW: 60, outH: 100 });
  });

  it('scales the output with the render scale', () => {
    expect(frameOf({ ...geo(), crop: { x: 0, y: 0, w: 0.5, h: 0.5 } }, 4000, 3000, 0.25)).toMatchObject({ outW: 500, outH: 375 });
  });

  it('fits a crop inside a straightened picture', () => {
    const g = { ...geo(), angle: 10 };
    expect(cropFits(g, 300, 200)).toBe(false);
    const fitted = fitCrop(g, 300, 200);
    expect(cropFits({ ...g, crop: fitted }, 300, 200)).toBe(true);
    expect(fitted.w).toBeGreaterThan(0.6);
    expect(fitted.w / fitted.h).toBeCloseTo(1, 5);
    const square = largestCrop(10, 300, 200, 1);
    expect((square.w * 300) / (square.h * 200)).toBeCloseTo(1, 4);
    expect(cropFits({ ...g, crop: square }, 300, 200)).toBe(true);
  });

  it('moves and resizes inside the picture, keeping a ratio', () => {
    const c = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
    expect(moveCrop(c, 1, 1)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    const r = resizeCrop(c, 'se', 0.2, 0, 3 / 2, 300, 200);
    expect((r.w * 300) / (r.h * 200)).toBeCloseTo(1.5, 5);
    const a = applyAspect({ x: 0, y: 0, w: 1, h: 1 }, 1, 300, 200);
    expect(a.h).toBe(1);
    expect(a.w * 300).toBeCloseTo(200, 6);
  });

  it('maps source points back to the output, through turns, flips and straightening', () => {
    const g = { ...geo(), rotate: 90, flipH: true, angle: 7, crop: { x: 0.1, y: 0.2, w: 0.7, h: 0.6 } };
    const f = frameOf(g, 400, 300, 0.5);
    for (const [x, y] of [
      [0, 0],
      [12.5, 80],
      [f.outW, f.outH],
    ] as const) {
      const [sx, sy] = mapPoint(f, x, y);
      const [bx, by] = unmapPoint(f, sx, sy);
      expect(bx).toBeCloseTo(x, 6);
      expect(by).toBeCloseTo(y, 6);
    }
    expect(frameScale(f)).toBeCloseTo(2, 6);
  });
});
