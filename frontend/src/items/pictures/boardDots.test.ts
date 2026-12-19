/**
 * @file boardDots.test.ts
 * @description Tests the whiteboard's dots: they come up while the pointer moves and settle after it stops, they hold still with reduced motion, and they draw at any zoom.
 */
import { describe, expect, it, vi } from 'vitest';
import { paletteFrom } from '@frameer/clay/clayPalette';
import { drawBoardDots, lift } from './boardDots';

const pal = paletteFrom((name) => (name === '--clay-top' ? '0.42' : name.includes('shade') || name.includes('warm') ? '60, 40, 20' : '#A39C92'), false);

function counting() {
  const calls = { arc: 0 };
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => (key in target ? target[key] : key === 'arc' ? () => (calls.arc += 1) : vi.fn()),
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

describe('lift', () => {
  it('is full while the pointer moves, settles after it stops, and is nothing without a pointer', () => {
    expect(lift(null, 1000)).toBe(0);
    expect(lift({ x: 0, y: 0, at: 1000 }, 1500)).toBe(1);
    const settling = lift({ x: 0, y: 0, at: 0 }, 1650);
    expect(settling).toBeGreaterThan(0);
    expect(settling).toBeLessThan(1);
    expect(lift({ x: 0, y: 0, at: 0 }, 5000)).toBe(0);
  });
});

describe('drawBoardDots', () => {
  it('keeps going while the dots near the pointer are up, and stops once they settle', () => {
    const { ctx } = counting();
    expect(drawBoardDots(ctx, 400, 300, pal, { scrollX: 0, scrollY: 0, zoom: 1 }, { x: 10, y: 10, at: 0 }, 100, false)).toBe(true);
    expect(drawBoardDots(ctx, 400, 300, pal, { scrollX: 0, scrollY: 0, zoom: 1 }, { x: 10, y: 10, at: 0 }, 9000, false)).toBe(false);
    expect(drawBoardDots(ctx, 400, 300, pal, { scrollX: 0, scrollY: 0, zoom: 1 }, { x: 10, y: 10, at: 0 }, 100, true)).toBe(false);
  });

  it('thins the grid out when zoomed far out', () => {
    const near = counting();
    drawBoardDots(near.ctx, 480, 480, pal, { scrollX: 0, scrollY: 0, zoom: 1 }, null, 0, false);
    const far = counting();
    drawBoardDots(far.ctx, 480, 480, pal, { scrollX: 0, scrollY: 0, zoom: 0.1 }, null, 0, false);
    expect(near.calls.arc).toBe(400);
    expect(far.calls.arc).toBeLessThan(near.calls.arc * 2);
  });
});
