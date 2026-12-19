/**
 * @file timelineRoute.test.ts
 * @description Dependency lines on the timeline never cross a bar (so never a bar's label): a straight elbow when there is room, a free column around bars in the way, and a lane between rows when the dependent starts before the predecessor ends. Each case checks every segment of the line against every bar's box.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { pathOf, routeDependency, type Obstacle, type Point } from './timelineRoute';

const ROW = 36;
/** A bar sits 6 px inside its row, like the view draws it. */
const box = (o: Obstacle) => ({ left: o.left, right: o.right, top: o.row * ROW + 6, bottom: o.row * ROW + ROW - 6 });

/** Whether the axis-aligned segment a-b passes through the box (touching the edge does not count). */
function crosses(a: Point, b: Point, o: Obstacle): boolean {
  const r = box(o);
  const x1 = Math.min(a.x, b.x);
  const x2 = Math.max(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const y2 = Math.max(a.y, b.y);
  return x2 > r.left && x1 < r.right && y2 > r.top && y1 < r.bottom;
}

function crossings(points: Point[], bars: Obstacle[]): number {
  let n = 0;
  for (let i = 1; i < points.length; i++) for (const bar of bars) if (crosses(points[i - 1] as Point, points[i] as Point, bar)) n++;
  return n;
}

const mid = (row: number) => row * ROW + ROW / 2;

describe('routeDependency', () => {
  it('draws one elbow when the dependent starts well after the predecessor ends', () => {
    const bars = [{ row: 0, left: 0, right: 100 }, { row: 1, left: 200, right: 300 }];
    const points = routeDependency({ from: { x: 100, y: mid(0) }, fromRow: 0, to: { x: 200, y: mid(1) }, toRow: 1, rowHeight: ROW, obstacles: bars });
    expect(points).toHaveLength(4);
    expect(crossings(points, bars)).toBe(0);
    expect(points[0]).toEqual({ x: 100, y: mid(0) });
    expect(points.at(-1)).toEqual({ x: 200, y: mid(1) });
  });

  it('turns in a free column when a bar of a row in between is in the way', () => {
    const bars = [{ row: 0, left: 0, right: 100 }, { row: 1, left: 90, right: 400 }, { row: 2, left: 300, right: 500 }];
    const points = routeDependency({ from: { x: 100, y: mid(0) }, fromRow: 0, to: { x: 300, y: mid(2) }, toRow: 2, rowHeight: ROW, obstacles: bars });
    expect(crossings(points, bars)).toBe(0);
  });

  it('uses the lane between two rows when the dependent starts before the predecessor ends', () => {
    const bars = [{ row: 0, left: 50, right: 300 }, { row: 1, left: 100, right: 220 }];
    const points = routeDependency({ from: { x: 300, y: mid(0) }, fromRow: 0, to: { x: 100, y: mid(1) }, toRow: 1, rowHeight: ROW, obstacles: bars });
    expect(crossings(points, bars)).toBe(0);
    // Along the line between the two rows, then in from the left of the dependent's bar.
    expect(points.some((p) => p.y === ROW)).toBe(true);
    expect(points.at(-2)).toEqual({ x: 92, y: mid(1) });
  });

  it('also clears the bars in between when the predecessor is below the dependent', () => {
    const bars = [{ row: 0, left: 100, right: 160 }, { row: 1, left: 40, right: 400 }, { row: 2, left: 0, right: 120 }];
    const points = routeDependency({ from: { x: 120, y: mid(2) }, fromRow: 2, to: { x: 100, y: mid(0) }, toRow: 0, rowHeight: ROW, obstacles: bars });
    expect(crossings(points, bars)).toBe(0);
    expect(points.some((p) => p.y === ROW)).toBe(true);
  });

  it('is a straight line for two bars in one row', () => {
    const points = routeDependency({ from: { x: 50, y: mid(3) }, fromRow: 3, to: { x: 120, y: mid(3) }, toRow: 3, rowHeight: ROW, obstacles: [] });
    expect(points).toEqual([{ x: 50, y: mid(3) }, { x: 120, y: mid(3) }]);
  });
});

describe('pathOf', () => {
  it('writes the points as an SVG path', () => {
    expect(pathOf([{ x: 1, y: 2 }, { x: 3, y: 2 }, { x: 3, y: 9 }])).toBe('M 1 2 L 3 2 L 3 9');
  });
});
