/**
 * @file grain.test.ts
 * @description Grain's calibration: Amount spans subtle (25) to heavy (100, a pushed ISO 3200 film) as sRGB spread on mid grey, at full size and at fit-to-screen, with fine particles at the default Size; Size runs from the finest grain to a coarse pushed 3200 film (never blotchy), most of its travel on fine to medium grain; the screen proxy shows the grain the saved full-size photo shows when the screen shrinks it to the same size (grainScale, for grain sizes 25, 50 and 100); grainScale keeps the old proportional fall-off below its knee, so old recipes' small renders stay as they were; and colour grain adds chroma noise to colour photos only.
 */
import { describe, expect, it } from 'vitest';
import { linearToSrgb, type Vec3 } from './color';
import { grainCellsOf, paramsOf } from './params';
import { finish, GRAIN_KNEE, grainScale } from './pixel';
import { defaultRecipe, type Recipe } from './recipe';

const recipe = (fx: Partial<Recipe['effects']>, profile: Recipe['profile'] = 'color'): Recipe => {
  const r = defaultRecipe();
  return { ...r, profile, effects: { ...r.effects, ...fx } };
};

/**
 * The spread (standard deviation, in 8-bit sRGB levels of the green channel) of a flat linear grey `v` rendered with
 * grain at a long edge of `L` pixels (3:2) and box-shrunk to a long edge of `D`, as a screen shows it, over a window
 * of up to 120 × 120 shown pixels.
 */
function spread(r: Recipe, v: number, L: number, D: number): number {
  const P = paramsOf(r, 99);
  const H = Math.round((L * 2) / 3);
  const f = L / D;
  let s = 0;
  let s2 = 0;
  let n = 0;
  for (let oy = 0; oy < 120; oy++)
    for (let ox = 0; ox < 120; ox++) {
      let acc = 0;
      let k = 0;
      for (let y = Math.floor(oy * f); y < Math.max(Math.floor(oy * f) + 1, Math.floor((oy + 1) * f)); y++)
        for (let x = Math.floor(ox * f); x < Math.max(Math.floor(ox * f) + 1, Math.floor((ox + 1) * f)); x++) {
          acc += linearToSrgb(Math.min(1, Math.max(0, finish([v, v, v], x, y, L, H, P)[1]))) * 255;
          k++;
        }
      const m = acc / k;
      s += m;
      s2 += m * m;
      n++;
    }
  const mean = s / n;
  return Math.sqrt(s2 / n - mean * mean);
}

describe('grain', () => {
  it('spans subtle to heavy: Amount 100 is a pushed ISO 3200 film with fine particles, 25 a fine grain', () => {
    const at = (grain: number, L: number, D: number, grainSize = 25) => spread(recipe({ grain, grainSize }), 0.18, L, D);
    // Full size at 100 % and at fit-to-screen (a 6000-pixel photo on a 1200-pixel screen).
    expect(at(100, 6000, 6000)).toBeGreaterThan(15);
    expect(at(100, 6000, 1200)).toBeGreaterThan(5);
    expect(at(100, 6000, 1200, 100)).toBeGreaterThan(13);
    expect(at(50, 6000, 6000)).toBeGreaterThan(5);
    expect(at(25, 6000, 6000)).toBeLessThan(4);
    expect(at(25, 6000, 1200)).toBeGreaterThan(0.5);
    expect(at(0, 6000, 1200)).toBeLessThan(0.01);
  });

  it('runs Size from the finest grain to a coarse pushed 3200 film, most of the travel fine to medium', () => {
    expect(grainCellsOf(0)).toBeCloseTo(4800, 6);
    expect(grainCellsOf(100)).toBeCloseTo(1000, 6);
    // The default is fine 35 mm scan grain: a pixel and a half on a 24 MP photo.
    expect(6000 / grainCellsOf(25)).toBeGreaterThan(1.4);
    expect(6000 / grainCellsOf(25)).toBeLessThan(1.7);
    for (let s = 0; s < 100; s += 5) expect(grainCellsOf(s + 5)).toBeLessThan(grainCellsOf(s));
    // The first half of the slider spans less of the range (in log cells) than the second.
    const span = (a: number, b: number) => Math.log(grainCellsOf(a) / grainCellsOf(b));
    expect(span(0, 50)).toBeLessThan(0.65 * span(50, 100));
  });

  it('shows on the screen proxy what the saved photo shows at the same viewing size', () => {
    for (const grainSize of [25, 50, 100]) {
      const r = recipe({ grain: 80, grainSize });
      const saved = spread(r, 0.18, 6000, 1200);
      // The proxy rendered at the screen's size, and a 1732-pixel proxy shrunk by the screen.
      for (const preview of [spread(r, 0.18, 1200, 1200), spread(r, 0.18, 1732, 1200)]) {
        expect(preview / saved, `size ${grainSize}: ${preview.toFixed(2)} vs ${saved.toFixed(2)}`).toBeGreaterThan(0.88);
        expect(preview / saved, `size ${grainSize}: ${preview.toFixed(2)} vs ${saved.toFixed(2)}`).toBeLessThan(1.12);
      }
    }
  });

  it('falls off in proportion below the knee, as before, and reaches full strength smoothly', () => {
    for (const x of [0.01, 0.075, 0.2, GRAIN_KNEE]) expect(grainScale(x)).toBe(x);
    const e = 1e-6;
    expect((grainScale(GRAIN_KNEE + e) - grainScale(GRAIN_KNEE)) / e).toBeCloseTo(1, 4);
    expect(grainScale(1)).toBeGreaterThan(0.7);
    expect(grainScale(1)).toBeLessThan(0.85);
    expect(grainScale(4)).toBeGreaterThan(0.99);
    for (let x = 0.1; x < 6; x += 0.1) expect(grainScale(x + 0.1)).toBeGreaterThan(grainScale(x));
  });

  it('gives colour photos colour grain, and black and white none', () => {
    const chroma = (r: Recipe) => {
      const P = paramsOf(r, 5);
      let sum = 0;
      for (let y = 0; y < 60; y++)
        for (let x = 0; x < 60; x++) {
          const c: Vec3 = finish([0.18, 0.18, 0.18], x, y, 1600, 1067, P);
          sum += Math.abs(c[0] - c[1]) + Math.abs(c[1] - c[2]);
        }
      return sum / 3600;
    };
    expect(chroma(recipe({ grain: 80 }))).toBe(0);
    expect(chroma(recipe({ grain: 80, grainColor: 100 }))).toBeGreaterThan(0.01);
    expect(chroma(recipe({ grain: 80, grainColor: 100 }, 'mono'))).toBe(0);
  });
});
