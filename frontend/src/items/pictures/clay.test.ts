/**
 * @file clay.test.ts
 * @description Tests for Frameer's clay kit as Drift uses it: the projection, the palette from tokens, materials, the small motion helpers, the sun and the seasonal visitors.
 */
import { describe, expect, it } from 'vitest';
import { Clay, arc, easeOut, hash, material, phaseOf, sunAt } from '@frameer/clay/clay';
import { drawVisitor, roomForVisitor, seasonOf } from '@frameer/clay/visitors';
import { paletteFrom } from '@frameer/clay/clayPalette';

const TOKENS: Record<string, string> = {
  '--clay-0': '#FFFFFF',
  '--clay-1': '#F7F5F2',
  '--clay-2': '#EDEAE5',
  '--clay-3': '#E0DBD3',
  '--clay-4': '#CAC3B9',
  '--clay-5': '#A39C92',
  '--clay-6': '#77716A',
  '--clay-7': '#4A4642',
  '--clay-8': '#2A2725',
  '--coral': '#E8705F',
  '--coral-strong': '#C24F3B',
  '--clay-coral-light': '#F4A595',
  '--clay-shade': '60, 40, 20',
  '--clay-warm': '255, 176, 128',
  '--clay-top': '0.42',
  '--clay-side': '0.1',
};
const pal = paletteFrom((name) => TOKENS[name] ?? '', false);

describe('paletteFrom', () => {
  it('reads the nine greys in order and the numbers as numbers', () => {
    expect(pal.g).toHaveLength(9);
    expect(pal.g[0]).toBe('#FFFFFF');
    expect(pal.g[8]).toBe('#2A2725');
    expect(pal.top).toBe(0.42);
    expect(pal.coral).toBe('#E8705F');
  });

  it('falls back to the light numbers when a token is missing', () => {
    const bare = paletteFrom(() => '', true);
    expect(bare.top).toBe(0.42);
    expect(bare.side).toBe(0.1);
    expect(bare.dark).toBe(true);
  });
});

describe('Clay projection', () => {
  // The projection never touches the context, so a stand-in is enough.
  const K = new Clay({} as CanvasRenderingContext2D, 100, 50, 10, pal);

  it('puts the origin at the origin', () => {
    expect(K.p(0, 0, 0)).toEqual([100, 50]);
  });

  it('runs x down to the right, y down to the left and z straight up', () => {
    const [xr, xd] = K.p(1, 0, 0);
    const [yl, yd] = K.p(0, 1, 0);
    const [zx, zy] = K.p(0, 0, 1);
    expect(xr).toBeGreaterThan(100);
    expect(xd).toBeGreaterThan(50);
    expect(yl).toBeLessThan(100);
    expect(yd).toBeGreaterThan(50);
    expect(zx).toBe(100);
    expect(zy).toBe(40);
  });

  it('draws a flat circle as a 2:1 ellipse', () => {
    const [, , rx, ry] = K.ell(0, 0, 0, 1);
    expect(rx / ry).toBeCloseTo(Math.sqrt(3), 3);
  });
});

describe('material', () => {
  it('lights the top and darkens the right face of the base color', () => {
    const m = material('#808080', pal);
    expect(m.l).toBe('#808080');
    expect(parseInt(m.t.slice(1, 3), 16)).toBeGreaterThan(0x80);
    expect(parseInt(m.r.slice(1, 3), 16)).toBeLessThan(0x80);
  });
});

describe('phaseOf', () => {
  it.each([
    [4, 'night'],
    [5, 'morning'],
    [10.9, 'morning'],
    [11, 'day'],
    [17, 'evening'],
    [20.9, 'evening'],
    [21, 'night'],
  ])('at %s is %s', (hour, phase) => {
    expect(phaseOf(hour)).toBe(phase);
  });
});

describe('motion helpers', () => {
  it('eases from 0 to 1 and clamps outside', () => {
    expect(easeOut(-1)).toBe(0);
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(2)).toBe(1);
    expect(easeOut(0.5)).toBeGreaterThan(0.5);
  });

  it('arcs from a to b, highest in the middle', () => {
    expect(arc([0, 0], [10, 0], 0, 5)).toEqual([0, 0]);
    expect(arc([0, 0], [10, 0], 1, 5)[0]).toBe(10);
    expect(arc([0, 0], [10, 0], 0.5, 5)[1]).toBeCloseTo(-5);
  });

  it('hashes to a stable number in [0, 1)', () => {
    expect(hash(3)).toBe(hash(3));
    for (let i = 0; i < 50; i++) {
      expect(hash(i)).toBeGreaterThanOrEqual(0);
      expect(hash(i)).toBeLessThan(1);
    }
  });
});

describe('sunAt', () => {
  it('is down at night and highest at noon', () => {
    expect(sunAt(3).up).toBe(false);
    expect(sunAt(22).up).toBe(false);
    expect(sunAt(13.25).elev).toBeCloseTo(1, 1);
    expect(sunAt(7).elev).toBeLessThan(sunAt(12).elev);
  });

  it('casts shadows right in the morning and left in the evening, longest when low', () => {
    expect(sunAt(8).dx).toBeGreaterThan(0);
    expect(sunAt(19).dx).toBeLessThan(0);
    expect(sunAt(7).len).toBeGreaterThan(sunAt(13).len);
  });
});

describe('visitors', () => {
  it('follow the northern seasons', () => {
    expect(seasonOf(3)).toBe('spring');
    expect(seasonOf(6)).toBe('summer');
    expect(seasonOf(9)).toBe('autumn');
    expect(seasonOf(0)).toBe('winter');
  });

  it('only visit pictures large enough to hold one', () => {
    expect(roomForVisitor(280, 168)).toBe(true);
    expect(roomForVisitor(44, 44)).toBe(false);
  });

  it('draw in every season, and nothing outside their crossing', () => {
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string | symbol, unknown>, {
      get: (target, key) => (key in target ? target[key] : () => calls.push(String(key))),
      set: (target, key, value) => {
        target[key] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) drawVisitor(ctx, 300, 200, pal, season, 0.5, 3);
    expect(calls.length).toBeGreaterThan(0);
    calls.length = 0;
    drawVisitor(ctx, 300, 200, pal, 'autumn', 1.2, 3);
    expect(calls).toEqual([]);
  });
});
