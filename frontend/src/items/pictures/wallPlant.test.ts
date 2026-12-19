/**
 * @file wallPlant.test.ts
 * @description Tests the wall plant: the thirst it shows eases back to fresh while it is watered (at once with reduced motion), and it draws fresh, thirsty and mid-watering in both themes, saying where it can be clicked and moving only while the can pours; the fallen leaf lies on the desk only when it is very thirsty.
 */
import { describe, expect, it, vi } from 'vitest';
import { Clay } from '@frameer/clay/clay';
import { paletteFrom } from '@frameer/clay/clayPalette';
import { drawFallenLeaf, drawWallPlant, shownThirst, WATER_MS, type PlantLive } from './wallPlant';

const palette = (dark: boolean) => paletteFrom((name) => (name.startsWith('--clay-') && /\d$/.test(name) ? '#A39C92' : name === '--clay-top' ? '0.42' : name.includes('shade') || name.includes('warm') ? '60, 40, 20' : '#E8705F'), dark);

function fakeContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop: vi.fn() };
  return new Proxy({} as Record<string | symbol, unknown>, {
    // Each method is made once, so its calls can be counted.
    get: (target, key) => {
      if (!(key in target)) target[key] = key === 'createLinearGradient' || key === 'createRadialGradient' ? () => gradient : vi.fn();
      return target[key];
    },
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

const clay = (ctx = fakeContext(), dark = false) => new Clay(ctx, 250, 200, 80, palette(dark));

describe('shownThirst', () => {
  const watered: PlantLive = { thirst: 0, from: 1, wateredAt: 1000 };

  it('eases from the old thirst to fresh while the can pours', () => {
    expect(shownThirst(watered, 1100, false)).toBe(1);
    const mid = shownThirst(watered, 2300, false);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(shownThirst(watered, 1000 + WATER_MS, false)).toBe(0);
  });

  it('is fresh at once with reduced motion, and shows the thirst when it has not been watered this visit', () => {
    expect(shownThirst(watered, 1100, true)).toBe(0);
    expect(shownThirst({ thirst: 0.6, from: 0, wateredAt: 0 }, 5000, false)).toBe(0.6);
  });
});

describe('drawWallPlant', () => {
  it('draws fresh, thirsty and being watered in both themes, and says where it can be clicked', () => {
    for (const dark of [false, true]) {
      for (const plant of [{ thirst: 0, from: 0, wateredAt: 0 }, { thirst: 1, from: 1, wateredAt: 0 }, { thirst: 0, from: 1, wateredAt: 500 }]) {
        for (const now of [600, 1000, 1500, 2600]) {
          const spot = drawWallPlant(clay(fakeContext(), dark), plant, now, now, false);
          expect(spot.r).toBeGreaterThan(0);
          expect(spot.moving).toBe(plant.wateredAt > 0 && now - plant.wateredAt < WATER_MS);
        }
      }
    }
  });

  it('settles at once with reduced motion', () => {
    expect(drawWallPlant(clay(), { thirst: 0, from: 1, wateredAt: 500 }, 600, 0, true).moving).toBe(false);
  });
});

describe('drawFallenLeaf', () => {
  it('lies on the desk only when the plant is very thirsty', () => {
    const drawn = (thirst: number) => {
      const ctx = fakeContext();
      drawFallenLeaf(clay(ctx), { thirst, from: thirst, wateredAt: 0 }, 1000, false);
      return vi.mocked(ctx.fill).mock.calls.length > 0;
    };
    expect(drawn(0.5)).toBe(false);
    expect(drawn(1)).toBe(true);
  });
});
