/**
 * @file timelineRoute.ts
 * @description Routes a finish-to-start dependency line on the timeline so it never runs through a bar, and so never through a bar's label. The line leaves the predecessor's bar, turns down (or up) in a free column between the bars of the rows in between, and enters the dependent's bar from its left; when the dependent starts too early for that, it travels along the line between two rows (bars sit inside their rows, so the line is clear of them) and enters from the left. Pure, so the geometry is tested.
 * Used by: the timeline view.
 */

export interface Point {
  x: number;
  y: number;
}

/** A bar (or summary bar) as the line must avoid it: the row it is in and its horizontal extent. */
export interface Obstacle {
  row: number;
  left: number;
  right: number;
}

export interface RouteInput {
  /** Where the line leaves: the right edge of the predecessor's bar, at its row's middle. */
  from: Point;
  fromRow: number;
  /** Where it arrives: the left edge of the dependent's bar, at its row's middle. */
  to: Point;
  toRow: number;
  rowHeight: number;
  obstacles: readonly Obstacle[];
}

/** Space kept between a line and a bar it passes. */
const GAP = 4;
/** How far a line runs straight out of, and into, a bar. */
const STUB = 8;

/** Whether a vertical line at `x` clears every bar of the given rows. */
function clear(x: number, rows: ReadonlySet<number>, obstacles: readonly Obstacle[]): boolean {
  return obstacles.every((o) => !rows.has(o.row) || x < o.left - GAP || x > o.right + GAP);
}

/** The free column closest to `want`, at or above `min`: `want` itself, or just beside a bar that is in the way. */
function freeColumn(want: number, min: number, rows: ReadonlySet<number>, obstacles: readonly Obstacle[]): number {
  if (clear(want, rows, obstacles)) return want;
  const candidates = obstacles.filter((o) => rows.has(o.row)).flatMap((o) => [o.left - GAP - 1, o.right + GAP + 1]).filter((x) => x >= min && clear(x, rows, obstacles));
  return candidates.sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0] ?? Math.max(want, ...obstacles.filter((o) => rows.has(o.row)).map((o) => o.right + GAP + 1));
}

/** The corner points of the line from the predecessor to the dependent. */
export function routeDependency({ from, fromRow, to, toRow, rowHeight, obstacles }: RouteInput): Point[] {
  if (fromRow === toRow) return [from, to];
  const between = new Set<number>();
  for (let r = Math.min(fromRow, toRow) + 1; r < Math.max(fromRow, toRow); r++) between.add(r);

  // One elbow: out of the predecessor, along a free column, into the dependent, when there is room before its start.
  if (from.x + 2 * STUB <= to.x) {
    const x = freeColumn(from.x + STUB, from.x + GAP, between, obstacles);
    if (x <= to.x - GAP) return [from, { x, y: from.y }, { x, y: to.y }, to];
  }

  // Too tight (or blocked): down the free column, along the line between two rows, and in from the left.
  const downward = toRow > fromRow;
  const lane = downward ? toRow * rowHeight : (toRow + 1) * rowHeight;
  const out = freeColumn(from.x + STUB, from.x + GAP, between, obstacles);
  const into = to.x - STUB;
  return [from, { x: out, y: from.y }, { x: out, y: lane }, { x: into, y: lane }, { x: into, y: to.y }, to];
}

/** The SVG path through the points. */
export function pathOf(points: readonly Point[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
}
