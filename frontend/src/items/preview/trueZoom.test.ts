/**
 * @file trueZoom.test.ts
 * @description A photo's zoom in real pixels: the true scale of fit for a known photo, screen and pixel ratio, 100 % as one original pixel per screen pixel, the range (fit or 100 % to 800 %), the stops + and − walk through, the double click's target, the percentage's wording and the original's size from metadata.
 */
import { describe, expect, it } from 'vitest';
import { fitScaleOf, isFit, isOneToOne, MAX_TRUE_ZOOM, oneToOne, originalSize, percentLabel, stepZoom, toggleZoom, trueLimits } from './trueZoom';

/** A 4000 × 3000 photo fitted 940 CSS px wide, on a 1× and a 2× screen. */
const FIT_1X = fitScaleOf(940, 1, 4000) ?? 0;
const FIT_2X = fitScaleOf(940, 2, 4000) ?? 0;

/** The true scales a run of steps goes through from fit. */
function walk(fitScale: number, direction: 1 | -1, from = 1, count = 9): number[] {
  const seen: number[] = [];
  let zoom = from;
  for (let i = 0; i < count; i++) {
    zoom = stepZoom(zoom, fitScale, direction);
    seen.push(Math.round(zoom * fitScale * 1000) / 1000);
  }
  return seen;
}

describe('fitScaleOf', () => {
  it('counts physical screen pixels per original pixel', () => {
    expect(FIT_1X).toBeCloseTo(0.235, 6);
    // The same CSS size on a 2× screen shows twice as many of the original's pixels.
    expect(FIT_2X).toBeCloseTo(0.47, 6);
    expect(percentLabel(FIT_1X)).toBe('24%');
    expect(percentLabel(FIT_2X)).toBe('47%');
  });

  it('is unknown while a size is missing', () => {
    expect(fitScaleOf(0, 1, 4000)).toBeNull();
    expect(fitScaleOf(940, 1, 0)).toBeNull();
  });
});

describe('100 %', () => {
  it('is one original pixel per screen pixel', () => {
    const zoom = oneToOne(FIT_2X);
    // 940 CSS px at fit, zoomed, times the pixel ratio: the original's 4000 pixels.
    expect(940 * zoom * 2).toBeCloseTo(4000, 6);
    expect(isOneToOne(zoom, FIT_2X)).toBe(true);
    expect(isOneToOne(1, FIT_2X)).toBe(false);
    expect(percentLabel(zoom * FIT_2X)).toBe('100%');
  });
});

describe('trueLimits', () => {
  it('runs from fit to 800 % for a photo larger than the screen', () => {
    const limits = trueLimits(FIT_1X);
    expect(limits.min).toBe(1);
    expect(limits.max * FIT_1X).toBeCloseTo(MAX_TRUE_ZOOM, 6);
  });

  it('reaches down to 100 % for a small picture that fits larger, and keeps fit when that is past 800 %', () => {
    expect(trueLimits(2)).toEqual({ min: 0.5, max: 4 });
    expect(trueLimits(10)).toEqual({ min: 0.1, max: 1 });
  });
});

describe('stepZoom', () => {
  it('walks up from fit through 25, 50, 100, 200, 400 and 800 % and stops there', () => {
    expect(walk(FIT_1X, 1)).toEqual([0.25, 0.5, 1, 2, 4, 8, 8, 8, 8]);
  });

  it('walks down to fit and stops there', () => {
    expect(walk(FIT_1X, -1, oneToOne(FIT_1X), 4)).toEqual([0.5, 0.25, 0.235, 0.235]);
    expect(stepZoom(1, FIT_1X, -1)).toBe(1);
  });

  it('leaves out a stop within 5 % of fit', () => {
    const fit = 0.24;
    expect(walk(fit, 1, 1, 2)).toEqual([0.5, 1]);
  });

  it('goes from 100 % up to fit and on for a small picture', () => {
    expect(walk(2, -1, 1, 2)).toEqual([1, 1]);
    expect(walk(2, 1, oneToOne(2), 4)).toEqual([2, 4, 8, 8]);
  });
});

describe('toggleZoom', () => {
  it('goes from fit to 100 % and from anywhere else back to fit', () => {
    expect(toggleZoom(1, FIT_1X)).toBeCloseTo(oneToOne(FIT_1X), 6);
    expect(toggleZoom(oneToOne(FIT_1X), FIT_1X)).toBe(1);
    expect(toggleZoom(3, FIT_1X)).toBe(1);
    expect(isFit(toggleZoom(3, FIT_1X))).toBe(true);
  });

  it('goes to 200 % when 100 % is about fit, so a double click still zooms', () => {
    expect(toggleZoom(1, 1.02) * 1.02).toBeCloseTo(2, 6);
  });
});

describe('percentLabel', () => {
  it('rounds to whole percents, with one decimal below 10 %', () => {
    expect(percentLabel(1)).toBe('100%');
    expect(percentLabel(8)).toBe('800%');
    expect(percentLabel(0.042)).toBe('4.2%');
  });
});

describe('originalSize', () => {
  it('reads the width and height the thumbnail job writes', () => {
    expect(originalSize({ width: 4032, height: 3024, tv: 3 })).toEqual({ width: 4032, height: 3024 });
    expect(originalSize({ width: 4032 })).toBeNull();
    expect(originalSize(null)).toBeNull();
    expect(originalSize('x')).toBeNull();
  });
});
