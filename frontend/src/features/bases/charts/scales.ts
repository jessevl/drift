/**
 * @file scales.ts
 * @description The small geometry kit under the charts: "nice" axis ticks, a linear scale, line and area paths (straight or smoothed), donut arcs, and compact number labels. No dependencies, so the chart chunk stays small.
 * Used by: the chart layouts.
 */

export interface Ticks {
  min: number;
  max: number;
  values: number[];
}

/** Round axis ticks that cover [lo, hi] with about `count` steps (1, 2, 5 times a power of ten). */
export function niceTicks(lo: number, hi: number, count = 5): Ticks {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1, values: [0, 1] };
  if (lo === hi) {
    if (lo === 0) return { min: 0, max: 1, values: [0, 0.5, 1] };
    hi = lo > 0 ? lo * 1.1 : 0;
    lo = lo > 0 ? 0 : lo * 1.1;
  }
  const raw = (hi - lo) / Math.max(1, count);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const values: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) values.push(Math.round(v / step) * step);
  return { min, max, values };
}

export interface Linear {
  (v: number): number;
}

/** Maps [d0, d1] to [r0, r1]. */
export function linear(d0: number, d1: number, r0: number, r1: number): Linear {
  const span = d1 - d0 || 1;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

export interface Pt {
  x: number;
  y: number;
}

const n = (v: number): string => (Math.round(v * 100) / 100).toString();

/** A polyline path, or a smooth one through the same points (Catmull-Rom turned into cubic curves). */
export function linePath(points: Pt[], smooth: boolean): string {
  const first = points[0];
  if (!first) return '';
  if (!smooth || points.length < 3) return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${n(p.x)},${n(p.y)}`).join('');
  let d = `M${n(first.x)},${n(first.y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    if (!p0 || !p1 || !p2 || !p3) continue;
    d += `C${n(p1.x + (p2.x - p0.x) / 6)},${n(p1.y + (p2.y - p0.y) / 6)},${n(p2.x - (p3.x - p1.x) / 6)},${n(p2.y - (p3.y - p1.y) / 6)},${n(p2.x)},${n(p2.y)}`;
  }
  return d;
}

/** The closed shape between a line and a baseline, for an area. */
export function areaPath(top: Pt[], bottom: Pt[], smooth: boolean): string {
  const last = bottom[bottom.length - 1];
  if (top.length === 0 || !last) return '';
  const back = [...bottom].reverse();
  const backPath = linePath(back, smooth).replace(/^M/, 'L');
  return `${linePath(top, smooth)}${backPath}Z`;
}

/** The path of a donut slice from angle a0 to a1 (radians, 0 at 12 o'clock, clockwise). */
export function arcPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const sweep = Math.min(a1 - a0, Math.PI * 2 - 0.0001);
  const e = a0 + sweep;
  const pt = (r: number, a: number): string => `${n(cx + r * Math.sin(a))},${n(cy - r * Math.cos(a))}`;
  const large = sweep > Math.PI ? 1 : 0;
  return `M${pt(r1, a0)}A${n(r1)},${n(r1)} 0 ${large} 1 ${pt(r1, e)}L${pt(r0, e)}A${n(r0)},${n(r0)} 0 ${large} 0 ${pt(r0, a0)}Z`;
}

/** A short axis label: 1.2k, 3.4M. */
export function compact(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return `${n(v / 1e9)}B`;
  if (a >= 1e6) return `${n(v / 1e6)}M`;
  if (a >= 1e4) return `${n(v / 1e3)}k`;
  return n(v);
}
