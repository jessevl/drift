/**
 * @file templateObjects.test.ts
 * @description Tests that every template object of Pages, Whiteboards and Bases draws, still and moving, and that an unknown template falls back to its set's blank without throwing.
 */
import { describe, expect, it, vi } from 'vitest';
import { paletteFrom } from '@frameer/clay/clayPalette';
import { drawTemplateObject, type BaseTemplateObject, type BoardTemplateObject, type PageTemplateObject } from './templateObjects';

const pal = paletteFrom((name) => (name.startsWith('--clay-') && /\d$/.test(name) ? '#A39C92' : name === '--clay-top' ? '0.42' : name.includes('shade') || name.includes('warm') ? '60, 40, 20' : '#E8705F'), false);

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

const SETS = {
  bases: ['blank', 'budget', 'crm', 'catalog', 'reading', 'content'] satisfies BaseTemplateObject[],
  pages: ['blank', 'meeting', 'plan', 'weekly', 'reading', 'journal'] satisfies PageTemplateObject[],
  boards: ['blank', 'mood', 'flow', 'kanban', 'mind', 'retro'] satisfies BoardTemplateObject[],
} as const;

describe('drawTemplateObject', () => {
  for (const set of ['bases', 'pages', 'boards'] as const) {
    it.each(SETS[set])(`draws ${set} %s still and moving`, (id) => {
      for (const t of [0, 1000, 4000]) expect(() => drawTemplateObject(fakeContext(), 40, 32, pal, set, id, t)).not.toThrow();
    });

    it(`falls back to the blank ${set} object for an unknown id`, () => {
      const ctx = fakeContext();
      expect(() => drawTemplateObject(ctx, 40, 32, pal, set, 'nope', 0)).not.toThrow();
      expect(() => drawTemplateObject(ctx, 40, 32, pal, set, 'constructor', 0)).not.toThrow();
      // The fake hands back a mock for anything never set, so a set fillStyle means the blank was drawn.
      expect(typeof ctx.fillStyle).not.toBe('function');
    });
  }
});
