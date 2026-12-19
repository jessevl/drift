/**
 * @file visualLayout.test.ts
 * @description Tests the Visual mode's geometry: tiles per row for a width, heading and tile lines per group, and the line each item sits on.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { groupByRecency } from '@/stores/selectors/recency';
import { HEADING_HEIGHT, visualColumns, visualLayout } from './visualLayout';

const NOW = new Date(2026, 9, 20, 12).getTime();
const day = (back: number, id: string) => makeItem({ id, updated: new Date(2026, 9, 20 - back, 9).toISOString() });

describe('visualColumns', () => {
  it('fits as many tiles as the width allows and always at least one', () => {
    expect(visualColumns(1000).columns).toBe(4);
    expect(visualColumns(1100).columns).toBe(5);
    expect(visualColumns(120)).toEqual({ columns: 1, tileWidth: 120 });
  });
});

describe('visualLayout', () => {
  const items = [day(0, 'a'), day(0, 'b'), day(0, 'c'), day(3, 'd')];

  it('puts a heading before each group and wraps tiles into lines', () => {
    const layout = visualLayout(groupByRecency(items, NOW), items, 420);
    expect(layout.columns).toBe(2);
    expect(layout.lines.map((line) => line.kind)).toEqual(['heading', 'tiles', 'tiles', 'heading', 'tiles']);
    expect(layout.lines[0]).toMatchObject({ label: 'Today', count: 3, height: HEADING_HEIGHT });
    expect(layout.lines[1]).toMatchObject({ indices: [0, 1] });
    expect(layout.lines[2]).toMatchObject({ indices: [2] });
  });

  it('knows the line of every item, for keyboard scrolling', () => {
    const layout = visualLayout(groupByRecency(items, NOW), items, 420);
    expect(layout.lineOf).toEqual([1, 1, 2, 4]);
  });

  it('has no lines without items', () => {
    expect(visualLayout([], [], 800).lines).toEqual([]);
  });
});
