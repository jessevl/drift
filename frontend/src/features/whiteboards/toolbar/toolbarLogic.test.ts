/**
 * @file toolbarLogic.test.ts
 * @description Tests the pure rules of the whiteboard toolbar: which dropdown entry is current or shown, where the style bar and the minimap place things, and zoom around the centre.
 * Used by: vitest.
 */
import { describe, expect, it } from 'vitest';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { minimapModel } from './minimapModel';
import { placeStyleBar } from './styleBarPlacement';
import { ARROWS, currentEntry, rememberEntry, SHAPES, shownEntry, TOOL_GROUPS } from './toolModel';
import { zoomAroundCenter } from './zoom';

describe('dropdown tools', () => {
  it('finds the current entry of the shapes group', () => {
    expect(currentEntry(SHAPES, 'ellipse', 'sharp')?.id).toBe('ellipse');
    expect(currentEntry(SHAPES, 'text', 'sharp')).toBeUndefined();
  });

  it('tells Arrow from Elbow arrow by the arrow type', () => {
    expect(currentEntry(ARROWS, 'arrow', 'sharp')?.id).toBe('arrow');
    expect(currentEntry(ARROWS, 'arrow', 'round')?.id).toBe('arrow');
    expect(currentEntry(ARROWS, 'arrow', 'elbow')?.id).toBe('elbow');
    expect(currentEntry(ARROWS, 'line', 'elbow')?.id).toBe('line');
  });

  it('shows the last used entry while another tool is active, the first before any use', () => {
    expect(shownEntry(SHAPES, 'selection', 'sharp', null).id).toBe('rectangle');
    expect(shownEntry(SHAPES, 'selection', 'sharp', 'diamond').id).toBe('diamond');
    expect(shownEntry(SHAPES, 'ellipse', 'sharp', 'diamond').id).toBe('ellipse');
  });

  it('remembers an entry only when the tool belongs to the group', () => {
    expect(rememberEntry(SHAPES, 'diamond', 'sharp', null)).toBe('diamond');
    expect(rememberEntry(SHAPES, 'text', 'sharp', 'ellipse')).toBe('ellipse');
  });
});

describe('dock flyouts', () => {
  it('groups shapes, arrows and drawing in the toolbar', () => {
    expect(TOOL_GROUPS.shapes.entries.map((entry) => entry.key)).toEqual(['R', 'D', 'O']);
    expect(TOOL_GROUPS.arrows.entries.map((entry) => entry.id)).toEqual(['arrow', 'elbow', 'line']);
    expect(TOOL_GROUPS.draw.entries.map((entry) => entry.tool)).toEqual(['freedraw', 'laser']);
  });

  it('finds the pen and the laser as members of the draw group', () => {
    expect(currentEntry(TOOL_GROUPS.draw.entries, 'laser', 'sharp')?.id).toBe('laser');
    expect(currentEntry(TOOL_GROUPS.draw.entries, 'freedraw', 'sharp')?.label).toBe('Pen');
    expect(currentEntry(TOOL_GROUPS.draw.entries, 'eraser', 'sharp')).toBeUndefined();
  });
});

const box = (id: string, x: number, y: number, width = 100, height = 60, extra: Record<string, unknown> = {}) =>
  ({ id, type: 'rectangle', x, y, width, height, isDeleted: false, backgroundColor: 'transparent', strokeColor: '#1e1e1e', ...extra }) as unknown as ExcalidrawElement;

describe('placeStyleBar', () => {
  const view = { scrollX: 0, scrollY: 0, width: 1200, height: 800 };

  it('centres the bar above the selection', () => {
    const placed = placeStyleBar([box('a', 400, 300)], view, 1, 420);
    expect(placed?.centerX).toBe(450);
    expect(placed?.top).toBe(300 - 12 - 44);
  });

  it('flips below the selection when there is no room above, and stays clear of the dock', () => {
    const placed = placeStyleBar([box('a', 0, 10)], view, 1, 420);
    expect(placed?.top).toBe(70 + 12);
    expect(placed?.centerX).toBe(84 + 210);
  });

  it('follows the scroll and the zoom', () => {
    const placed = placeStyleBar([box('a', 100, 400)], { ...view, scrollX: 100, scrollY: -100 }, 2, 420);
    expect(placed?.centerX).toBe(500);
    expect(placed?.top).toBe(600 - 56);
  });

  it('has no place for an empty selection', () => {
    expect(placeStyleBar([], view, 1, 420)).toBeNull();
  });
});

describe('minimapModel', () => {
  const view = { scrollX: 0, scrollY: 0, width: 1000, height: 600 };

  it('fits the drawing and the visible area into the box', () => {
    const model = minimapModel([box('a', 2000, 1000)], view, 1, 180, 110);
    for (const item of model.items) {
      expect(item.x).toBeGreaterThanOrEqual(0);
      expect(item.x + item.width).toBeLessThanOrEqual(180);
    }
    expect(model.viewport.x).toBeGreaterThanOrEqual(0);
  });

  it('maps a point on the map back to the board', () => {
    const model = minimapModel([box('a', 2000, 1000)], view, 1, 180, 110);
    const first = model.items[0];
    expect(first).toBeDefined();
    const center = model.toScene(first?.x ?? 0, first?.y ?? 0);
    expect(center.x).toBeCloseTo(2000);
    expect(center.y).toBeCloseTo(1000);
  });

  it('skips deleted elements and uses the stroke of an unfilled one', () => {
    const model = minimapModel([box('a', 0, 0, 10, 10, { isDeleted: true }), box('b', 0, 0, 10, 10, { backgroundColor: '#fbe2dd' }), box('c', 0, 0, 10, 10)], view, 1, 180, 110);
    expect(model.items.map((item) => [item.id, item.color])).toEqual([['b', '#fbe2dd'], ['c', '#1e1e1e']]);
  });
});

describe('zoomAroundCenter', () => {
  it('keeps the scene point at the centre of the view', () => {
    const view = { zoom: 1, scrollX: 0, scrollY: 0, width: 1000, height: 600 };
    const next = zoomAroundCenter(view, 2);
    // The centre showed scene point (500, 300); after the change it must still be at the centre.
    expect(1000 / 2 / next.zoom - next.scrollX).toBeCloseTo(500);
    expect(600 / 2 / next.zoom - next.scrollY).toBeCloseTo(300);
  });
});
