/**
 * @file emptyPictures.test.tsx
 * @description Tests Frameer's EmptyPictures slot as Drift uses it: a kind with a clay object draws the app's picture in the sized slot, a kind without one keeps Frameer's line picture, every clay object draws, and each stays inside its slot at the full, panel and compact sizes.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EmptyPictures, EmptyState } from '@frameer/components/ui/EmptyState';
import { Clay } from '@frameer/clay/clay';
import { paletteFrom } from '@frameer/clay/clayPalette';
import { drawEmpty, drawReel } from './empties';
import { EMPTY_SCENE, type EmptyScene } from './emptyScenes';

const picture = (kind: string) => (EMPTY_SCENE[kind] ? <span data-testid="clay-picture">{EMPTY_SCENE[kind]}</span> : null);

describe('EmptyPictures', () => {
  it('draws the clay object in the slot for a section kind', () => {
    render(
      <EmptyPictures picture={picture}>
        <EmptyState kind="trash" title="Nothing in the trash">
          Deleted items wait here.
        </EmptyState>
      </EmptyPictures>,
    );
    expect(screen.getByTestId('clay-picture')).toHaveTextContent('trash');
  });

  it('keeps the line picture when the app has no object for the kind', () => {
    render(
      <EmptyPictures picture={() => null}>
        <EmptyState kind="starred">No starred items.</EmptyState>
      </EmptyPictures>,
    );
    expect(screen.queryByTestId('clay-picture')).toBeNull();
    expect(document.querySelector('[data-empty-kind="starred"] svg')).not.toBeNull();
  });

  it('has a clay object for every Drive list: starred, shared, recent and activity', () => {
    for (const kind of ['starred', 'shared', 'recent', 'activity']) expect(EMPTY_SCENE[kind], kind).toBe(kind);
  });
});

describe('drawEmpty', () => {
  const pal = paletteFrom((name) => (name === '--clay-top' ? '0.42' : name.includes('shade') || name.includes('warm') ? '60, 40, 20' : '#A39C92'), false);
  const gradient = { addColorStop: vi.fn() };
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => (key in target ? target[key] : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => gradient : vi.fn()),
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;

  it.each(['drive', 'pages', 'tasks', 'whiteboards', 'bases', 'photos', 'album', 'trash', 'starred', 'shared', 'recent', 'activity'] satisfies EmptyScene[])('draws %s', (scene) => {
    expect(() => drawEmpty(ctx, 168, 120, pal, scene, 1000)).not.toThrow();
  });

  it('draws the film reel still and turning', () => {
    expect(() => drawReel(ctx, 120, 80, pal, 0)).not.toThrow();
    expect(() => drawReel(ctx, 120, 80, pal, 2400)).not.toThrow();
  });
});

describe('drawEmpty framing', () => {
  const pal = paletteFrom((name) => (name === '--clay-top' ? '0.42' : name.includes('shade') || name.includes('warm') ? '60, 40, 20' : '#A39C92'), false);
  const gradient = { addColorStop: () => undefined };
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, key) => (key in target ? target[key] : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => gradient : () => undefined),
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  // The vertical reach of the object: every point the clay kit projects (its shapes' corners and outlines).
  function reach(w: number, h: number, scene: EmptyScene): { top: number; bottom: number } {
    const project = Clay.prototype.p;
    let top = Infinity;
    let bottom = -Infinity;
    const spy = vi.spyOn(Clay.prototype, 'p').mockImplementation(function (this: Clay, x: number, y: number, z: number) {
      const out = project.call(this, x, y, z);
      top = Math.min(top, out[1]);
      bottom = Math.max(bottom, out[1]);
      return out;
    });
    drawEmpty(ctx, w, h, pal, scene, 0);
    spy.mockRestore();
    return { top, bottom };
  }

  // The slots of Frameer's EmptyState: full, panel and compact.
  const slots: [number, number][] = [[168, 120], [128, 92], [88, 64]];
  it.each(['drive', 'pages', 'tasks', 'whiteboards', 'bases', 'photos', 'album', 'trash', 'starred', 'shared', 'recent', 'activity'] satisfies EmptyScene[])('keeps %s inside its slot at every size', (scene) => {
    for (const [w, h] of slots) {
      const { top, bottom } = reach(w, h, scene);
      expect(top, `${scene} ${w}×${h} top`).toBeGreaterThanOrEqual(0);
      expect(bottom, `${scene} ${w}×${h} bottom`).toBeLessThanOrEqual(h);
    }
  });
});
