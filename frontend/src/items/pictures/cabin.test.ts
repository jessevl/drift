/**
 * @file cabin.test.ts
 * @description Tests that the Focus Cabin draws on a canvas without throwing, through the whole session and on a break, still and moving, in a portrait and a landscape box.
 */
import { describe, expect, it, vi } from 'vitest';
import { paletteFrom } from '@frameer/clay/clayPalette';
import { drawCabin } from './cabin';

const pal = paletteFrom((name) => (name.startsWith('--clay-') && /\d$/.test(name) ? '#36312F' : name === '--clay-top' ? '0.16' : name === '--clay-side' ? '0.3' : name.includes('shade') ? '0, 0, 0' : name.includes('warm') ? '255, 160, 112' : '#EC7663'), true);

// Records every call; gradients are objects with addColorStop.
function fakeContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop: vi.fn() };
  return new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => {
      if (key in target) return target[key];
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => gradient;
      return vi.fn();
    },
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

describe('drawCabin', () => {
  const sizes = [
    [400, 676],
    [900, 600],
  ] as const;

  it.each(sizes)('draws at %i x %i through the session and on a break, still and moving', (w, h) => {
    for (const left of [1, 0.5, 0]) {
      for (const onBreak of [false, true]) {
        for (const t of [0, 1500]) {
          expect(() => drawCabin(fakeContext(), w, h, t, pal, { left, onBreak })).not.toThrow();
        }
      }
    }
  });
});
