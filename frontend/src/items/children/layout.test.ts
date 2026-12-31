/**
 * @file layout.test.ts
 * @description Tests the geometry of the virtualized modes (tiles per row, line height, table template) and the keyboard movement rules.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { moveIndex, isEditable } from './keyboard';
import { fittingColumns, makeRoomFor, pictureHeight, ROW_HEIGHT, TILE_GAP, tableTemplate, tileLayout } from './layout';

describe('tileLayout', () => {
  it('fits as many columns as the width allows and shares the width out', () => {
    const layout = tileLayout(1000);
    expect(layout.columns).toBe(5);
    expect(layout.tileWidth * layout.columns + TILE_GAP * (layout.columns - 1)).toBeLessThanOrEqual(1000);
    expect(layout.tileWidth).toBeGreaterThanOrEqual(176);
  });

  it('never has fewer than one column', () => {
    expect(tileLayout(50).columns).toBe(1);
    expect(tileLayout(0).columns).toBe(1);
  });

  it('puts two tiles side by side on a phone', () => {
    for (const width of [288, 335, 357]) expect(tileLayout(width).columns).toBe(2);
    expect(tileLayout(287).columns).toBe(1);
  });

  it('gives grid tiles a 4:3 picture', () => {
    const grid = tileLayout(1000);
    expect(pictureHeight(grid.tileWidth)).toBe(Math.round(grid.tileWidth * 0.75));
  });

  it('counts the gap in the height of a line of tiles', () => {
    const { tileWidth, lineHeight } = tileLayout(900);
    expect(lineHeight).toBe(pictureHeight(tileWidth) + 58 + TILE_GAP);
  });
});

describe('tableTemplate', () => {
  it('gives the name the rest of the width, then the chosen columns, then the row menu', () => {
    expect(tableTemplate([])).toBe('minmax(240px, 1fr) 96px');
    expect(tableTemplate(['modified', 'size'])).toBe('minmax(240px, 1fr) 216px 84px 96px');
  });
});

describe('fittingColumns', () => {
  const all = ['people', 'tags', 'modified', 'size', 'type', 'created'] as const;

  it('keeps every chosen column in a wide table', () => {
    expect(fittingColumns(all, 1400)).toEqual([...all]);
  });

  it('drops the lowest-priority columns first as the table narrows', () => {
    expect(fittingColumns(all, 800)).toEqual(['modified', 'size']);
    expect(fittingColumns(all, 620)).toEqual(['modified']);
    expect(fittingColumns(all, 540)).toEqual([]);
  });

  it('leaves only the name in a very narrow table', () => {
    expect(fittingColumns(all, 300)).toEqual([]);
  });

  it('keeps the order the person chose and never adds a column they did not', () => {
    expect(fittingColumns(['tags', 'modified'], 600)).toEqual(['modified']);
    expect(fittingColumns(['size', 'modified'], 700)).toEqual(['size', 'modified']);
  });
});

describe('makeRoomFor', () => {
  it('adds the pick without unchecking anything when the table is wide enough', () => {
    expect(makeRoomFor(['people', 'tags', 'modified', 'size'], 'type', 1400)).toEqual(['people', 'tags', 'modified', 'size', 'type']);
  });

  it('unchecks the lowest-ranking other columns until the pick shows in a narrow table', () => {
    const next = makeRoomFor(['people', 'tags', 'modified', 'size'], 'type', 760);
    expect(next).toContain('type');
    expect(fittingColumns(next, 760)).toEqual(next);
    expect(next).toContain('modified');
    expect(next).not.toContain('people');
  });

  it('keeps only the pick when nothing else can stay with it', () => {
    expect(makeRoomFor(['people', 'tags', 'modified', 'size'], 'created', 600)).toEqual(['created']);
  });
});

describe('modes', () => {
  it('keeps the 52 px table row of the design', () => {
    expect(ROW_HEIGHT.table).toBe(52);
  });
});

describe('moveIndex', () => {
  it('moves by a row in a list', () => {
    expect(moveIndex('ArrowDown', 2, 10, 1)).toBe(3);
    expect(moveIndex('ArrowUp', 2, 10, 1)).toBe(1);
  });

  it('stops at the ends', () => {
    expect(moveIndex('ArrowUp', 0, 10, 1)).toBe(0);
    expect(moveIndex('ArrowDown', 9, 10, 1)).toBe(9);
    expect(moveIndex('ArrowDown', 8, 10, 4)).toBe(9);
  });

  it('moves by a column count in a grid, and left and right by one', () => {
    expect(moveIndex('ArrowDown', 1, 20, 5)).toBe(6);
    expect(moveIndex('ArrowUp', 6, 20, 5)).toBe(1);
    expect(moveIndex('ArrowRight', 1, 20, 5)).toBe(2);
    expect(moveIndex('ArrowLeft', 1, 20, 5)).toBe(0);
  });

  it('leaves left and right alone in a list', () => {
    expect(moveIndex('ArrowLeft', 3, 10, 1)).toBeNull();
    expect(moveIndex('ArrowRight', 3, 10, 1)).toBeNull();
  });

  it('goes to the first and last item with Home and End', () => {
    expect(moveIndex('Home', 5, 10, 1)).toBe(0);
    expect(moveIndex('End', 5, 10, 1)).toBe(9);
  });

  it('lands on the first item when nothing is active, on the last for End', () => {
    expect(moveIndex('ArrowDown', -1, 10, 1)).toBe(0);
    expect(moveIndex('ArrowLeft', -1, 10, 3)).toBe(0);
    expect(moveIndex('End', -1, 10, 1)).toBe(9);
  });

  it('does nothing for other keys or an empty list', () => {
    expect(moveIndex('a', 2, 10, 1)).toBeNull();
    expect(moveIndex('ArrowDown', -1, 0, 1)).toBeNull();
  });
});

describe('isEditable', () => {
  it('is true for text fields only', () => {
    expect(isEditable(document.createElement('input'))).toBe(true);
    expect(isEditable(document.createElement('textarea'))).toBe(true);
    expect(isEditable(document.createElement('div'))).toBe(false);
    expect(isEditable(null)).toBe(false);
  });
});
