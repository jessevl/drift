/**
 * @file scatter.ts
 * @description The scatter chart's geometry: the points of an `/aggregate` answer (x, y, group, size) become dots with linear axes, one color and marker shape per group, a radius from the size field, tick labels, grid lines and an accessible name each. Pure, so it is unit-tested without a DOM; the figure only draws what this returns.
 * Used by: the chart panel and the scatter figure.
 */
import type { BaseDoc } from '@/items/bases/types';
import { keyLabel } from './chartModel';
import type { ChartSpec } from './chartSpec';
import { compact, linear, niceTicks } from './scales';
import { SERIES_COUNT } from './patterns';

export interface ScatterDot {
  id: string;
  x: number;
  y: number;
  size: number | null;
  group: string;
  /** Index into the legend (the palette entry and the marker shape). */
  color: number;
  cx: number;
  cy: number;
  r: number;
  aria: string;
}

export interface ScatterLegendEntry {
  key: string;
  label: string;
  color: number;
  hidden: boolean;
}

export interface ScatterLayout {
  width: number;
  height: number;
  dots: ScatterDot[];
  legend: ScatterLegendEntry[];
  gridLines: { x1: number; y1: number; x2: number; y2: number }[];
  xTicks: { x: number; y: number; text: string }[];
  yTicks: { x: number; y: number; text: string }[];
  plot: { left: number; top: number; right: number; bottom: number };
  xName: string;
  yName: string;
  sizeName: string;
  empty: boolean;
}

const fmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const R_MIN = 3.5;
const R_MAX = 11;
const R_FIXED = 4.5;

/** The group key of a point as the chart treats it (the empty group is ''). */
const keyOf = (v: string | number | null | undefined): string => (v === null || v === undefined ? '' : String(v));

/** Lays out the points of a scatter. Dots of hidden groups are left out; the axes follow the dots drawn. */
export function layoutScatter(doc: BaseDoc, spec: ChartSpec, points: (string | number | null)[][], width: number, height: number): ScatterLayout {
  const xf = doc.fields[spec.x.field];
  const yf = doc.fields[spec.y.field];
  const gf = doc.fields[spec.groupBy.field];
  const sf = doc.fields[spec.sizeField];
  const xName = xf?.name ?? 'X';
  const yName = yf?.name ?? 'Y';
  const sizeName = sf?.name ?? '';

  const keys = [...new Set(points.map((p) => keyOf(p[2])))].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a < b ? -1 : a > b ? 1 : 0));
  const hidden = new Set(spec.groupBy.hidden);
  const legend: ScatterLegendEntry[] = gf
    ? keys.map((key, i) => ({
        key,
        label: keyLabel(gf, key, 'month'),
        color: i % SERIES_COUNT,
        hidden: hidden.has(key),
      }))
    : [];
  const colorOf = new Map(legend.map((e) => [e.key, e.color]));

  const shown = points.filter((p) => typeof p[0] === 'number' && typeof p[1] === 'number' && !(gf && hidden.has(keyOf(p[2]))));
  const plot = {
    left: 52,
    top: 12,
    right: Math.max(120, width - 16),
    bottom: Math.max(60, height - (spec.style.axisNames ? 44 : 30)),
  };
  const xs = shown.map((p) => Number(p[0]));
  const ys = shown.map((p) => Number(p[1]));
  const xt = niceTicks(Math.min(...xs), Math.max(...xs));
  const yt = niceTicks(Math.min(...ys), Math.max(...ys));
  const sx = linear(xt.min, xt.max, plot.left + 8, plot.right - 8);
  const sy = linear(yt.min, yt.max, plot.bottom - 8, plot.top + 8);

  const sizes = shown.map((p) => (typeof p[3] === 'number' ? p[3] : null)).filter((v): v is number => v !== null);
  const lo = sizes.length ? Math.min(...sizes) : 0;
  const hi = sizes.length ? Math.max(...sizes) : 0;
  const radius = (s: number | null): number => {
    if (!sf || s === null) return R_FIXED;
    if (hi === lo) return (R_MIN + R_MAX) / 2;
    // Area, not radius, follows the value, so a dot twice as large reads as twice the quantity.
    const t = Math.sqrt((s - lo) / (hi - lo));
    return R_MIN + t * (R_MAX - R_MIN);
  };

  const dots = shown
    .map((p, i): ScatterDot => {
      const x = Number(p[0]);
      const y = Number(p[1]);
      const size = typeof p[3] === 'number' ? p[3] : null;
      const group = keyOf(p[2]);
      const groupText = gf ? `, ${keyLabel(gf, group, 'month')}` : '';
      const sizeText = sf && size !== null ? `, ${sizeName} ${fmt.format(size)}` : '';
      return {
        id: String(i),
        x,
        y,
        size,
        group,
        color: colorOf.get(group) ?? 0,
        cx: sx(x),
        cy: sy(y),
        r: radius(size),
        aria: `${xName} ${fmt.format(x)}, ${yName} ${fmt.format(y)}${groupText}${sizeText}`,
      };
    })
    // Keyboard order is reading order: left to right, then bottom to top.
    .sort((a, b) => a.x - b.x || a.y - b.y);
  // Ids follow the keyboard order so a roving tab stop is simple.
  dots.forEach((d, i) => (d.id = String(i)));

  const empty = dots.length === 0;
  return {
    width,
    height,
    dots,
    legend,
    gridLines: empty
      ? []
      : [
          ...(spec.style.grid === 'horizontal' || spec.style.grid === 'both'
            ? yt.values.map((v) => ({
                x1: plot.left,
                y1: sy(v),
                x2: plot.right,
                y2: sy(v),
              }))
            : []),
          ...(spec.style.grid === 'vertical' || spec.style.grid === 'both'
            ? xt.values.map((v) => ({
                x1: sx(v),
                y1: plot.top,
                x2: sx(v),
                y2: plot.bottom,
              }))
            : []),
        ],
    xTicks: empty
      ? []
      : xt.values.map((v) => ({
          x: sx(v),
          y: plot.bottom + 16,
          text: compact(v),
        })),
    yTicks: empty
      ? []
      : yt.values.map((v) => ({
          x: plot.left - 8,
          y: sy(v) + 4,
          text: compact(v),
        })),
    plot,
    xName,
    yName,
    sizeName,
    empty,
  };
}

/** The next dot for an arrow key: left and down go back, right and up go forward, Home and End jump to the ends. */
export function nextDot(dots: ScatterDot[], from: ScatterDot, key: string): ScatterDot | undefined {
  const i = dots.findIndex((d) => d.id === from.id);
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return dots[i + 1];
    case 'ArrowLeft':
    case 'ArrowDown':
      return dots[i - 1];
    case 'Home':
      return dots[0];
    case 'End':
      return dots[dots.length - 1];
    default:
      return undefined;
  }
}

/** A one-sentence summary for the figure's accessible name. */
export function summarizeScatter(spec: ChartSpec, layout: ScatterLayout): string {
  const name = spec.title || 'Scatter chart';
  if (layout.empty) return `${name}: no data`;
  return `${name}: ${layout.yName} against ${layout.xName}, ${layout.dots.length} points`;
}
