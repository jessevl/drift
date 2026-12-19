/**
 * @file layout.ts
 * @description Turns a chart model into drawable geometry for the bar, horizontal bar, line, area and donut charts: marks (one per data point, each with its accessible label and tooltip anchor), grid lines, tick labels, series paths, the reference line and the donut center. The renderer only draws what this returns, so layouts are unit-tested without a DOM.
 * Used by: the chart renderer.
 */
import type { FieldDef } from '@/items/bases/types';
import { formatPercent, formatValue, type ChartModel } from './chartModel';
import type { ChartSpec } from './chartSpec';
import { areaPath, arcPath, compact, linePath, linear, niceTicks, type Pt } from './scales';
import { SERIES_COUNT } from './patterns';

export type Shape = { kind: 'rect'; x: number; y: number; w: number; h: number } | { kind: 'path'; d: string } | { kind: 'dot'; cx: number; cy: number; r: number };

export interface Mark {
  id: string;
  /** Index into the model's categories and series. */
  cat: number;
  series: number;
  /** Palette index of the series (or of the category for donuts and color-by-value bars). */
  color: number;
  shape: Shape;
  /** Where the tooltip points. */
  ax: number;
  ay: number;
  title: string;
  seriesLabel: string;
  valueText: string;
  percentText: string;
  /** The accessible name: "Housing, Checking: 1,450 (32%)". */
  aria: string;
  /** The on-chart data label, when the style asks for one. */
  text?: { x: number; y: number; value: string; anchor: 'start' | 'middle' | 'end' };
}

export interface TickLabel {
  x: number;
  y: number;
  text: string;
  anchor: 'start' | 'middle' | 'end';
}

export interface SeriesPath {
  series: number;
  color: number;
  line: string;
  area?: string;
}

export interface Layout {
  width: number;
  height: number;
  marks: Mark[];
  gridLines: { x1: number; y1: number; x2: number; y2: number }[];
  xTicks: TickLabel[];
  yTicks: TickLabel[];
  paths: SeriesPath[];
  reference?: { x1: number; y1: number; x2: number; y2: number; label: string; lx: number; ly: number };
  axisNames: { x?: { text: string; x: number; y: number }; y?: { text: string; x: number; y: number } };
  center?: { x: number; y: number; value: string; label: string };
  plot: { left: number; top: number; right: number; bottom: number };
}

const CHAR = 6.4;
const fit = (text: string, px: number): string => {
  const max = Math.max(3, Math.floor(px / CHAR));
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
};

function makeMark(model: ChartModel, spec: ChartSpec, yField: FieldDef | undefined, cat: number, series: number, color: number, shape: Shape, ax: number, ay: number, text?: Mark['text']): Mark {
  const raw = model.values[series]?.[cat] ?? 0;
  const share = model.percents[series]?.[cat] ?? 0;
  const title = model.categories[cat]?.label ?? '';
  const seriesLabel = model.legend.length > 1 ? (model.series[series]?.label ?? '') : '';
  const valueText = formatValue(spec, yField, raw);
  const percentText = formatPercent(share);
  return {
    id: `${cat}:${series}`,
    cat,
    series,
    color,
    shape,
    ax,
    ay,
    title,
    seriesLabel,
    valueText,
    percentText,
    aria: `${title}${seriesLabel ? `, ${seriesLabel}` : ''}: ${valueText} (${percentText}). Press Enter to see the rows.`,
    text,
  };
}

function labelText(spec: ChartSpec, m: { title: string; valueText: string; percentText: string }): string {
  switch (spec.style.dataLabels) {
    case 'value':
      return m.valueText;
    case 'percent':
      return m.percentText;
    case 'name':
      return m.title;
    default:
      return '';
  }
}

/** The value domain of the axis: from zero (unless "omit zero" asks for the data's own range) to the largest stack or value. */
function domain(model: ChartModel, spec: ChartSpec, stacked: boolean): { lo: number; hi: number } {
  let lo = 0;
  let hi = 0;
  let min = Infinity;
  const cats = model.categories.length;
  for (let c = 0; c < cats; c++) {
    let pos = 0;
    let neg = 0;
    for (const row of model.values) {
      const v = row[c] ?? 0;
      min = Math.min(min, v);
      if (stacked) {
        if (v >= 0) pos += v;
        else neg += v;
      } else {
        hi = Math.max(hi, v);
        lo = Math.min(lo, v);
      }
    }
    if (stacked) {
      hi = Math.max(hi, pos);
      lo = Math.min(lo, neg);
    }
  }
  const ref = spec.style.referenceLine.value;
  if (ref !== null) {
    hi = Math.max(hi, ref);
    lo = Math.min(lo, ref);
  }
  if (spec.y.omitZero && Number.isFinite(min) && min > 0) lo = min - (hi - min) * 0.1;
  return { lo, hi };
}

function grid(spec: ChartSpec) {
  return { h: spec.style.grid === 'horizontal' || spec.style.grid === 'both', v: spec.style.grid === 'vertical' || spec.style.grid === 'both' };
}

/** Lays out a vertical or horizontal bar chart. */
function layoutBars(model: ChartModel, spec: ChartSpec, yField: FieldDef | undefined, width: number, height: number, horizontal: boolean): Layout {
  const stacked = spec.style.bars === 'stacked' && model.series.length > 1;
  const { lo, hi } = domain(model, spec, stacked);
  const ticks = niceTicks(lo, hi, horizontal ? Math.max(2, Math.floor(width / 90)) : Math.max(2, Math.floor(height / 55)));
  const nCat = model.categories.length;
  const longest = Math.max(...model.categories.map((c) => c.label.length), 1);
  const left = horizontal ? Math.min(150, Math.max(48, longest * CHAR + 14)) : 52 + (spec.style.axisNames ? 14 : 0);
  const bottom = (horizontal ? 26 : 30) + (spec.style.axisNames ? 16 : 0);
  const top = spec.style.dataLabels !== 'none' || spec.style.referenceLine.value !== null ? 22 : 12;
  const right = horizontal && spec.style.dataLabels !== 'none' ? 56 : 14;
  const plot = { left, top, right: width - right, bottom: height - bottom };
  const pw = plot.right - plot.left;
  const ph = plot.bottom - plot.top;

  const val = horizontal ? linear(ticks.min, ticks.max, plot.left, plot.right) : linear(ticks.min, ticks.max, plot.bottom, plot.top);
  const bandSize = (horizontal ? ph : pw) / Math.max(1, nCat);
  const inner = bandSize * 0.72;
  const nSeries = Math.max(1, model.series.length);
  const barSize = stacked ? inner : inner / nSeries;
  const zero = val(0);
  const layout: Layout = { width, height, marks: [], gridLines: [], xTicks: [], yTicks: [], paths: [], axisNames: {}, plot };

  const g = grid(spec);
  for (const t of ticks.values) {
    const p = val(t);
    if (horizontal) {
      if (spec.style.grid !== 'none') layout.gridLines.push({ x1: p, y1: plot.top, x2: p, y2: plot.bottom });
      layout.xTicks.push({ x: p, y: plot.bottom + 16, text: compact(t), anchor: 'middle' });
    } else {
      if (g.h) layout.gridLines.push({ x1: plot.left, y1: p, x2: plot.right, y2: p });
      layout.yTicks.push({ x: plot.left - 8, y: p + 4, text: compact(t), anchor: 'end' });
    }
  }
  if (!horizontal && g.v) for (let c = 0; c < nCat; c++) layout.gridLines.push({ x1: plot.left + bandSize * (c + 0.5), y1: plot.top, x2: plot.left + bandSize * (c + 0.5), y2: plot.bottom });

  const every = horizontal ? 1 : Math.max(1, Math.ceil((longest * CHAR + 6) / bandSize));
  for (let c = 0; c < nCat; c++) {
    const cat = model.categories[c];
    if (!cat) continue;
    const mid = (horizontal ? plot.top : plot.left) + bandSize * (c + 0.5);
    if (horizontal) layout.yTicks.push({ x: plot.left - 8, y: mid + 4, text: fit(cat.label, left - 14), anchor: 'end' });
    else if (c % every === 0) layout.xTicks.push({ x: mid, y: plot.bottom + 16, text: fit(cat.label, bandSize * every - 4), anchor: 'middle' });
  }

  const above = new Map<number, { pos: number; neg: number }>();
  for (let c = 0; c < nCat; c++) above.set(c, { pos: zero, neg: zero });
  for (let s = 0; s < model.series.length; s++) {
    const series = model.series[s];
    if (!series) continue;
    for (let c = 0; c < nCat; c++) {
      const v = model.values[s]?.[c] ?? 0;
      const start = (horizontal ? plot.top : plot.left) + bandSize * c + (bandSize - inner) / 2;
      const acc = above.get(c) ?? { pos: zero, neg: zero };
      let from = zero;
      let to = val(v);
      if (stacked) {
        if (v >= 0) {
          from = acc.pos;
          to = from + (val(v) - zero);
          acc.pos = to;
        } else {
          from = acc.neg;
          to = from + (val(v) - zero);
          acc.neg = to;
        }
      }
      const offset = stacked ? 0 : barSize * s;
      const color = spec.style.colorByValue && model.series.length === 1 ? (model.categories[c]?.color ?? c % SERIES_COUNT) : series.color;
      const lo2 = Math.min(from, to);
      const len = Math.max(Math.abs(to - from), v === 0 ? 0 : 1);
      const shape: Shape = horizontal ? { kind: 'rect', x: lo2, y: start + offset, w: len, h: Math.max(1, barSize - (stacked ? 0 : 2)) } : { kind: 'rect', x: start + offset, y: lo2, w: Math.max(1, barSize - (stacked ? 0 : 2)), h: len };
      const ax = shape.kind === 'rect' ? shape.x + shape.w / 2 : 0;
      const ay = shape.kind === 'rect' ? (horizontal ? shape.y + shape.h / 2 : shape.y) : 0;
      const mark = makeMark(model, spec, yField, c, s, color, shape, horizontal && shape.kind === 'rect' ? shape.x + shape.w : ax, ay);
      // On a stack, one label per column: the total, on the top segment.
      const topOfStack = !stacked || s === model.series.length - 1;
      if (spec.style.dataLabels !== 'none' && topOfStack && shape.kind === 'rect') {
        const colTotal = stacked ? model.values.reduce((a, row) => a + (row[c] ?? 0), 0) : v;
        const base = { title: stacked ? (model.categories[c]?.label ?? '') : mark.title, valueText: stacked ? formatValue(spec, yField, colTotal) : mark.valueText, percentText: stacked ? formatPercent(model.percents.reduce((a, row) => a + (row[c] ?? 0), 0)) : mark.percentText };
        mark.text = horizontal
          ? { x: shape.x + shape.w + 5, y: shape.y + shape.h / 2 + 4, value: labelText(spec, base), anchor: 'start' }
          : { x: shape.x + shape.w / 2, y: (v >= 0 ? shape.y : shape.y + shape.h) + (v >= 0 ? -5 : 14), value: labelText(spec, base), anchor: 'middle' };
      }
      layout.marks.push(mark);
    }
  }

  const ref = spec.style.referenceLine.value;
  if (ref !== null) {
    const p = val(ref);
    layout.reference = horizontal ? { x1: p, y1: plot.top, x2: p, y2: plot.bottom, label: spec.style.referenceLine.label, lx: p + 4, ly: plot.top - 6 } : { x1: plot.left, y1: p, x2: plot.right, y2: p, label: spec.style.referenceLine.label, lx: plot.right, ly: p - 5 };
  }
  if (spec.style.axisNames) {
    layout.axisNames = horizontal
      ? { x: { text: model.yLabel, x: (plot.left + plot.right) / 2, y: height - 4 }, y: { text: model.xLabel, x: 12, y: (plot.top + plot.bottom) / 2 } }
      : { x: { text: model.xLabel, x: (plot.left + plot.right) / 2, y: height - 4 }, y: { text: model.yLabel, x: 12, y: (plot.top + plot.bottom) / 2 } };
  }
  return layout;
}

/** Lays out a line or an area chart (areas stack when there are several series). */
function layoutLines(model: ChartModel, spec: ChartSpec, yField: FieldDef | undefined, width: number, height: number): Layout {
  const area = spec.type === 'area';
  const stacked = area && model.series.length > 1;
  const { lo, hi } = domain(model, spec, stacked);
  const ticks = niceTicks(lo, hi, Math.max(2, Math.floor(height / 55)));
  const nCat = model.categories.length;
  const longest = Math.max(...model.categories.map((c) => c.label.length), 1);
  const plot = { left: 52 + (spec.style.axisNames ? 14 : 0), top: spec.style.dataLabels !== 'none' || spec.style.referenceLine.value !== null ? 24 : 14, right: width - 18, bottom: height - 30 - (spec.style.axisNames ? 16 : 0) };
  const x = (c: number): number => (nCat === 1 ? (plot.left + plot.right) / 2 : plot.left + ((plot.right - plot.left) * c) / (nCat - 1));
  const y = linear(ticks.min, ticks.max, plot.bottom, plot.top);
  const layout: Layout = { width, height, marks: [], gridLines: [], xTicks: [], yTicks: [], paths: [], axisNames: {}, plot };
  const step = nCat === 1 ? plot.right - plot.left : (plot.right - plot.left) / (nCat - 1);
  const every = Math.max(1, Math.ceil((longest * CHAR + 10) / Math.max(1, step)));

  for (const t of ticks.values) {
    if (spec.style.grid === 'horizontal' || spec.style.grid === 'both') layout.gridLines.push({ x1: plot.left, y1: y(t), x2: plot.right, y2: y(t) });
    layout.yTicks.push({ x: plot.left - 8, y: y(t) + 4, text: compact(t), anchor: 'end' });
  }
  for (let c = 0; c < nCat; c++) {
    const cat = model.categories[c];
    if (!cat) continue;
    if (spec.style.grid === 'vertical' || spec.style.grid === 'both') layout.gridLines.push({ x1: x(c), y1: plot.top, x2: x(c), y2: plot.bottom });
    if (c % every === 0) layout.xTicks.push({ x: x(c), y: plot.bottom + 16, text: fit(cat.label, step * every - 2), anchor: nCat === 1 ? 'middle' : c === 0 ? 'start' : c === nCat - 1 ? 'end' : 'middle' });
  }

  const base = new Array<number>(nCat).fill(0);
  // An average, a median or an extreme of no rows is no value: an unstacked line bridges the point instead of dipping to 0.
  const gaps = !stacked && !spec.y.cumulative && spec.y.agg !== 'count' && spec.y.agg !== 'sum';
  model.series.forEach((series, s) => {
    const top: Pt[] = [];
    const bottom: Pt[] = [];
    for (let c = 0; c < nCat; c++) {
      if (gaps && (model.counts[s]?.[c] ?? 0) === 0) continue;
      const v = model.values[s]?.[c] ?? 0;
      const from = stacked ? (base[c] ?? 0) : 0;
      const to = from + v;
      if (stacked) base[c] = to;
      top.push({ x: x(c), y: y(to) });
      bottom.push({ x: x(c), y: y(stacked ? from : Math.max(ticks.min, Math.min(0, ticks.max))) });
      const text = spec.style.dataLabels === 'none' ? undefined : { x: x(c), y: y(to) - 9, value: '', anchor: 'middle' as const };
      const mark = makeMark(model, spec, yField, c, s, series.color, { kind: 'dot', cx: x(c), cy: y(to), r: nCat > 60 ? 2.5 : 4 }, x(c), y(to), text);
      if (mark.text) mark.text.value = labelText(spec, mark);
      layout.marks.push(mark);
    }
    layout.paths.push({ series: s, color: series.color, line: linePath(top, spec.style.smooth), area: area ? areaPath(top, bottom, spec.style.smooth) : undefined });
  });

  const ref = spec.style.referenceLine.value;
  if (ref !== null) layout.reference = { x1: plot.left, y1: y(ref), x2: plot.right, y2: y(ref), label: spec.style.referenceLine.label, lx: plot.right, ly: y(ref) - 5 };
  if (spec.style.axisNames) layout.axisNames = { x: { text: model.xLabel, x: (plot.left + plot.right) / 2, y: height - 4 }, y: { text: model.yLabel, x: 12, y: (plot.top + plot.bottom) / 2 } };
  return layout;
}

/** Lays out a donut: one slice per category, the total in the center. */
function layoutDonut(model: ChartModel, spec: ChartSpec, yField: FieldDef | undefined, width: number, height: number): Layout {
  const cx = width / 2;
  const cy = height / 2;
  const labelRoom = spec.style.dataLabels === 'none' ? 8 : 34;
  const r1 = Math.max(20, Math.min(width / 2, height / 2) - labelRoom);
  const r0 = r1 * 0.6;
  const layout: Layout = { width, height, marks: [], gridLines: [], xTicks: [], yTicks: [], paths: [], axisNames: {}, plot: { left: 0, top: 0, right: width, bottom: height } };
  const row = model.values[0] ?? [];
  const sum = row.reduce((a, v) => a + Math.max(0, v), 0);
  let angle = 0;
  row.forEach((raw, c) => {
    const v = Math.max(0, raw);
    if (sum <= 0 || v === 0) return;
    const sweep = (v / sum) * Math.PI * 2;
    const mid = angle + sweep / 2;
    const text = spec.style.dataLabels === 'none' ? undefined : { x: cx + (r1 + 8) * Math.sin(mid), y: cy - (r1 + 8) * Math.cos(mid) + 4, value: '', anchor: (Math.sin(mid) > 0.2 ? 'start' : Math.sin(mid) < -0.2 ? 'end' : 'middle') as 'start' | 'end' | 'middle' };
    const mark = makeMark(model, spec, yField, c, 0, model.categories[c]?.color ?? c % SERIES_COUNT, { kind: 'path', d: arcPath(cx, cy, r0, r1, angle, angle + sweep) }, cx + ((r0 + r1) / 2) * Math.sin(mid), cy - ((r0 + r1) / 2) * Math.cos(mid), text);
    if (mark.text) mark.text.value = labelText(spec, mark);
    layout.marks.push(mark);
    angle += sweep;
  });
  if (spec.style.centerValue) layout.center = { x: cx, y: cy, value: formatValue(spec, yField, model.total), label: model.yLabel };
  return layout;
}

/** The geometry of a chart in a width by height box. */
export function layoutChart(model: ChartModel, spec: ChartSpec, yField: FieldDef | undefined, width: number, height: number): Layout {
  switch (spec.type) {
    case 'donut':
      return layoutDonut(model, spec, yField, width, height);
    case 'line':
    case 'area':
      return layoutLines(model, spec, yField, width, height);
    case 'barH':
      return layoutBars(model, spec, yField, width, height, true);
    default:
      return layoutBars(model, spec, yField, width, height, false);
  }
}

/** The mark one arrow key moves to. Horizontal bars run their categories down the page, so their keys swap. */
export function neighbor(marks: Mark[], from: Mark, key: string, horizontal: boolean, donut: boolean): Mark | undefined {
  const catKeys = donut ? ['ArrowRight', 'ArrowDown'] : horizontal ? ['ArrowDown'] : ['ArrowRight'];
  const catBack = donut ? ['ArrowLeft', 'ArrowUp'] : horizontal ? ['ArrowUp'] : ['ArrowLeft'];
  const seriesCount = new Set(marks.map((m) => m.series)).size;
  const serKeys = horizontal ? ['ArrowRight'] : ['ArrowDown'];
  const serBack = horizontal ? ['ArrowLeft'] : ['ArrowUp'];
  const bySeries = (dc: number, ds: number): Mark | undefined => {
    if (dc !== 0) {
      const same = marks.filter((m) => m.series === from.series).sort((a, b) => a.cat - b.cat);
      const i = same.findIndex((m) => m.cat === from.cat);
      return same[i + dc];
    }
    const all = [...new Set(marks.map((m) => m.series))].sort((a, b) => a - b);
    const target = all[all.indexOf(from.series) + ds];
    return target === undefined ? undefined : marks.find((m) => m.series === target && m.cat === from.cat);
  };
  if (catKeys.includes(key)) return bySeries(1, 0);
  if (catBack.includes(key)) return bySeries(-1, 0);
  if (seriesCount > 1 && serKeys.includes(key)) return bySeries(0, 1);
  if (seriesCount > 1 && serBack.includes(key)) return bySeries(0, -1);
  if (key === 'Home') return marks.filter((m) => m.series === from.series).sort((a, b) => a.cat - b.cat)[0];
  if (key === 'End') return marks.filter((m) => m.series === from.series).sort((a, b) => b.cat - a.cat)[0];
  return undefined;
}
