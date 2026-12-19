/**
 * @file objects.test.ts
 * @description Tests that the ten small clay objects (the lantern and the settings pages' objects) draw on a canvas without throwing, still and moving, lit and unlit, in both of the boxes they are drawn in.
 */
import { describe, expect, it, vi } from 'vitest';
import { paletteFrom } from '@frameer/clay/clayPalette';
import { drawObject } from './objects';

const pal = paletteFrom((name) => (name.startsWith('--clay-') && /\d$/.test(name) ? '#A39C92' : name === '--clay-top' ? '0.42' : name.includes('shade') || name.includes('warm') ? '60, 40, 20' : '#E8705F'), false);
const darkPal = { ...pal, dark: true };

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

const NAMES = ['lantern', 'lighthouse', 'bookshelf', 'keys', 'boxes', 'lamp', 'chairs', 'hourglass', 'padlock', 'plug'] as const;

describe('drawObject', () => {
  it.each(NAMES)('draws the %s still and moving, in both boxes', (name) => {
    for (const [w, h] of [
      [120, 96],
      [64, 60],
    ] as const) {
      for (const t of [0, 1500]) {
        expect(() => drawObject(fakeContext(), w, h, pal, name, t)).not.toThrow();
      }
    }
  });

  it.each(NAMES)('draws the %s lit at night, in both themes', (name) => {
    expect(() => drawObject(fakeContext(), 64, 60, pal, name, 1500, 'night')).not.toThrow();
    expect(() => drawObject(fakeContext(), 64, 60, darkPal, name, 0, 'evening')).not.toThrow();
  });
});
