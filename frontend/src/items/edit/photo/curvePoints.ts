/**
 * @file curvePoints.ts
 * @description Editing a point curve: moving a point (kept between its neighbours, the ends only up and down) and adding one (refused when another is that close or the curve holds sixteen).
 * Used by: CurveSection.
 */

export type Points = [number, number][];

const MAX_POINTS = 16;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Point i moved to (x, y), kept between its neighbours; the ends move only up and down. */
export function movePoint(points: Points, i: number, x: number, y: number): Points {
  const next = points.map((p) => [...p] as [number, number]);
  const last = points.length - 1;
  const lo = i === 0 ? 0 : (points[i - 1]?.[0] ?? 0) + 0.01;
  const hi = i === last ? 1 : (points[i + 1]?.[0] ?? 1) - 0.01;
  next[i] = [i === 0 ? 0 : i === last ? 1 : Math.min(hi, Math.max(lo, x)), clamp01(y)];
  return next;
}

/** A new point at input x on the curve, and its index; null when one is already that close or there are too many. */
export function addPoint(points: Points, x: number, y: number): { points: Points; index: number } | null {
  if (points.length >= MAX_POINTS || points.some((p) => Math.abs(p[0] - x) < 0.02)) return null;
  const next = [...points, [clamp01(x), clamp01(y)] as [number, number]].sort((a, b) => a[0] - b[0]);
  return { points: next, index: next.findIndex((p) => p[0] === clamp01(x)) };
}

