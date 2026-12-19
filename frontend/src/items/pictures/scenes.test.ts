/**
 * @file scenes.test.ts
 * @description Tests for the clay scenes' rules: the desk's props by day and hour, the boat for each sync state, and that each scene draws on a canvas without throwing.
 */
import { describe, expect, it, vi } from 'vitest';
import { paletteFrom } from '@frameer/clay/clayPalette';
import { boatFor, drawBoat, drawPaperBoat } from './boat';
import { deskProps } from './desk';
import { drawMoment } from './moments';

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

describe('deskProps', () => {
  it('sets out books, a blanket and a candle late at night', () => {
    expect(deskProps('night', new Date(2026, 9, 31, 23, 30))).toEqual(['books', 'blanket', 'candle']);
    expect(deskProps('night', new Date(2026, 9, 31, 2, 0))).toEqual(['books', 'blanket', 'candle']);
  });

  it('keeps a mug in the middle by day, with the weekday prop on the right', () => {
    const friday = new Date(2026, 9, 30, 9, 0);
    const [daily, middle, weekday] = deskProps('morning', friday);
    expect(middle).toBe('mug');
    expect(weekday).toBe('tulips');
    expect(daily).not.toBe(weekday);
  });

  it('never puts the same prop twice on the desk', () => {
    for (let day = 1; day <= 31; day++) {
      const props = deskProps('day', new Date(2026, 9, day, 13, 0));
      expect(new Set(props).size).toBe(3);
    }
  });
});

describe('boatFor', () => {
  it.each([
    ['syncing', 'day', 'sail'],
    ['pending', 'day', 'crate'],
    ['offline', 'evening', 'moored'],
    ['error', 'night', 'conflict'],
    ['synced', 'morning', 'idle'],
    ['synced', 'night', 'lantern'],
  ] as const)('%s in the %s is %s', (sync, phase, boat) => {
    expect(boatFor(sync, phase)).toBe(boat);
  });
});

describe('drawing', () => {
  it('draws the boat in every state', () => {
    for (const st of ['idle', 'sail', 'crate', 'moored', 'conflict', 'lantern', 'done'] as const) {
      expect(() => drawBoat(fakeContext(), 50, 40, 12, st, 1000, pal)).not.toThrow();
    }
  });

  it('draws the three moments, still and moving', () => {
    for (const moment of ['parcel', 'keys', 'cup'] as const) {
      expect(() => drawMoment(fakeContext(), 140, 96, pal, moment, 0)).not.toThrow();
      expect(() => drawMoment(fakeContext(), 140, 96, pal, moment, 2000)).not.toThrow();
    }
  });

  it('draws the paper boat still and bobbing', () => {
    expect(() => drawPaperBoat(fakeContext(), 11, 13, 6, 0, pal)).not.toThrow();
    expect(() => drawPaperBoat(fakeContext(), 11, 13, 6, 1200, pal, 3)).not.toThrow();
  });
});
