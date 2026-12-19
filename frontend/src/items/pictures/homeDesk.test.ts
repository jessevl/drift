/**
 * @file homeDesk.test.ts
 * @description Tests Home's desk: the events between two days (a card flies to the tray for each task done, up to three, from the board's last places; one is pinned when the board gains), and that the desk draws in every hour, for every kind of work, with the journal shut and open, the parcel, every sync state, typing, the pointer, cards in flight and the wall plant being watered, telling the canvas while something still moves.
 */
import { describe, expect, it, vi } from 'vitest';
import { paletteFrom } from '@frameer/clay/clayPalette';
import { deskEvents, drawHomeDesk, EVENT_MS, QUIET_DESK, type DeskLive, type HomeDeskModel } from './homeDesk';
import { WATER_MS } from './wallPlant';

const pal = paletteFrom((name) => (name.startsWith('--clay-') && /\d$/.test(name) ? '#A39C92' : name === '--clay-top' ? '0.42' : name.includes('shade') || name.includes('warm') ? '60, 40, 20' : '#E8705F'), false);

function fakeContext(): CanvasRenderingContext2D {
  const gradient = { addColorStop: vi.fn() };
  return new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => (key in target ? target[key] : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => gradient : vi.fn()),
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

const live = (over: Partial<DeskLive> = {}): DeskLive => ({ pointer: null, typedAt: 0, aim: 0, lampFlip: false, plant: { thirst: 0, from: 0, wateredAt: 0 }, ...over });
const day: HomeDeskModel = { ...QUIET_DESK, due: 3, overdue: 1, done: 2, streak: 4 };

describe('deskEvents', () => {
  it('flies a card to the tray for each task done, from the board’s last places', () => {
    const events = deskEvents(day, { ...day, due: 1, done: 4 }, 1000);
    expect(events).toEqual([
      { kind: 'done', slot: 3, at: 1000 },
      { kind: 'done', slot: 2, at: 1260 },
    ]);
  });

  it('flies at most three, and pins a card when the board gains', () => {
    expect(deskEvents(QUIET_DESK, { ...QUIET_DESK, done: 7 }, 0).filter((e) => e.kind === 'done')).toHaveLength(3);
    expect(deskEvents(day, { ...day, due: 4 }, 50)).toEqual([{ kind: 'pinned', slot: 4, at: 50 }]);
    expect(deskEvents(day, day, 50)).toEqual([]);
  });
});

describe('drawHomeDesk', () => {
  it('draws in every hour, with every kind of work, the journal shut and open, and every sync state', () => {
    const hours = [8, 13, 19, 21, 23, 2];
    const works = [null, 'drive', 'pages', 'tasks', 'whiteboards', 'bases', 'photos'] as const;
    const syncs = ['synced', 'syncing', 'pending', 'offline', 'error'] as const;
    hours.forEach((hour, i) => {
      const model: HomeDeskModel = { ...day, work: works[i % works.length] ?? null, journal: i % 2 === 0, news: i % 3 === 0, sync: syncs[i % syncs.length] ?? 'synced' };
      expect(() => drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 9, 31, hour, 10), model, live(), [], 1000, 1000, false)).not.toThrow();
    });
  });

  it('turns the lamp toward the pointer, and keeps moving until it gets there', () => {
    const hand = live({ pointer: { x: 1, y: 0.5 } });
    const out = drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 9, 31, 20), day, hand, [], 1000, 1000, false);
    expect(hand.aim).toBeGreaterThan(0);
    expect(out.moving).toBe(true);
    expect(out.lamp.r).toBeGreaterThan(0);
  });

  it('keeps moving while a card flies or while you type, and settles at once with reduced motion', () => {
    const flying = [{ kind: 'done' as const, slot: 1, at: 900 }];
    expect(drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 9, 31, 10), day, live(), flying, 1000, 1000, false).moving).toBe(true);
    expect(drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 9, 31, 10), day, live(), flying, 900 + EVENT_MS, 1000, false).moving).toBe(false);
    expect(drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 9, 31, 10), day, live({ typedAt: 900 }), [], 1000, 1000, false).moving).toBe(true);
    expect(drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 9, 31, 10), day, live({ pointer: { x: 0, y: 0 } }), flying, 1000, 0, true).moving).toBe(false);
  });

  it('shows where the plant is, and keeps moving while it is watered, thirsty or fresh', () => {
    for (const thirst of [0, 0.5, 1]) {
      const out = drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 10, 1, 10), day, live({ plant: { thirst, from: thirst, wateredAt: 0 } }), [], 1000, 1000, false);
      expect(out.moving).toBe(false);
      expect(out.plant.r).toBeGreaterThan(0);
    }
    const watered = live({ plant: { thirst: 0, from: 1, wateredAt: 900 } });
    expect(drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 10, 1, 10), day, watered, [], 1000, 1000, false).moving).toBe(true);
    expect(drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 10, 1, 10), day, watered, [], 900 + WATER_MS, 1000, false).moving).toBe(false);
    expect(drawHomeDesk(fakeContext(), 500, 300, pal, new Date(2026, 10, 1, 10), day, watered, [], 1000, 0, true).moving).toBe(false);
  });
});
