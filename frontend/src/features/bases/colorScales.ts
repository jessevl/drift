/**
 * @file colorScales.ts
 * @description Color scales and data bars over a number field, next to the filter-based color rules: a scale shades each cell between two hues (or three, with the median in the middle) by where its value sits between the column's lowest and highest value; a data bar fills the cell's width in proportion. Colors are the hue tokens mixed in CSS (`color-mix`), so they follow the theme and the text keeps its ink.
 * Used by: the grid, the Color panel.
 */
import type { CSSProperties } from 'react';
import { cellOf } from '@/items/bases/evaluate';
import type { BaseDoc, BaseRow, ConditionalColor, FieldDef, ViewDef } from '@/items/bases/types';
import { hueVar, toHue, type HueName } from '@frameer/lib/hues';

export interface ScaleStats {
  min: number;
  max: number;
  median: number;
}

/** The lowest, highest and median value of a number field over the rows (null without numbers). */
export function scaleStats(rows: BaseRow[], field: FieldDef): ScaleStats | null {
  const values = rows.map((r) => cellOf(r, field)).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b);
  if (values.length === 0) return null;
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 === 1 ? (values[mid] ?? 0) : ((values[mid - 1] ?? 0) + (values[mid] ?? 0)) / 2;
  return { min: values[0] ?? 0, max: values[values.length - 1] ?? 0, median };
}

/** Where a value sits between two others, 0 to 1 (0.5 when they are equal). */
const position = (value: number, low: number, high: number) => (high === low ? 0.5 : Math.max(0, Math.min(1, (value - low) / (high - low))));

const mix = (a: HueName, b: HueName, share: number) => `color-mix(in oklab, ${hueVar(b, 'fill')} ${Math.round(share * 100)}%, ${hueVar(a, 'fill')})`;

/** The background of a cell under a color scale. */
export function scaleColor(hues: HueName[], value: number, stats: ScaleStats): string {
  const [low, a, b] = hues;
  if (!low) return 'transparent';
  if (hues.length >= 3 && a && b) {
    return value <= stats.median ? mix(low, a, position(value, stats.min, stats.median)) : mix(a, b, position(value, stats.median, stats.max));
  }
  return mix(low, a ?? low, position(value, stats.min, stats.max));
}

/** A data bar's share of the cell width, 0 to 1; zero sits at the left when every value is positive. */
export function barShare(value: number, stats: ScaleStats): number {
  const low = Math.min(0, stats.min);
  return position(value, low, Math.max(stats.max, low));
}

export interface CellScale {
  /** The background of a color scale. */
  style?: CSSProperties;
  /** A data bar: its width share and hue. */
  bar?: { share: number; hue: HueName };
}

/** The scale and bar of each cell under the view's rules (the grid memoizes it per change of the rules or the rows). */
export function cellScales(doc: BaseDoc, view: ViewDef, rows: BaseRow[]): (row: BaseRow, fieldId: string) => CellScale | undefined {
  const prepared = view.colors
    .filter((r: ConditionalColor) => (r.kind === 'scale' || r.kind === 'bar') && r.field && doc.fields[r.field])
    .flatMap((rule) => {
      const field = doc.fields[rule.field ?? ''];
      const stats = field ? scaleStats(rows, field) : null;
      return field && stats ? [{ rule, field, stats }] : [];
    });
  if (prepared.length === 0) return () => undefined;
  return (row: BaseRow, fieldId: string) => {
    let out: CellScale | undefined;
    for (const { rule, field, stats } of prepared) {
      if (field.id !== fieldId) continue;
      const value = cellOf(row, field);
      if (typeof value !== 'number') continue;
      out ??= {};
      if (rule.kind === 'scale' && !out.style) {
        const hues = (rule.scale ?? []).map((h) => toHue(h)).filter((h): h is HueName => h !== null);
        out.style = { background: scaleColor(hues.length >= 2 ? hues : ['red', 'green'], value, stats) };
      }
      if (rule.kind === 'bar' && !out.bar) out.bar = { share: barShare(value, stats), hue: toHue(rule.color) ?? 'blue' };
    }
    return out;
  };
}
