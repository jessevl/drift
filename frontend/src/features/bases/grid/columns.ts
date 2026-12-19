/**
 * @file columns.ts
 * @description The columns of a grid view as geometry: the frozen ones first (the primary field always, then every field the view pins), each with its width, its left edge while frozen (they stay put under a sideways scroll) and whether it wraps its text. Pure, so the header, the rows and the footer line up.
 * Used by: the base view (column order) and the grid.
 */
import type { CSSProperties } from 'react';
import type { BaseDoc, FieldDef, ViewDef } from '@/items/bases/types';
import { defaultColumnWidth } from './layout';

/** The row-number column on the left of every grid. */
export const NUMBER_COL = 48;
/** The "+ Field" ghost column after the last field. */
export const GHOST_COL = 104;

export interface Column {
  field: FieldDef;
  width: number;
  /** Frozen: it stays on the left while the grid scrolls sideways. */
  pinned: boolean;
  /** The sticky left edge of a frozen column (after the row numbers and the frozen columns before it). */
  left: number;
  /** The last frozen column carries the shadow edge. */
  edge: boolean;
  /** Its cells wrap their text onto more lines instead of cutting it. */
  wrap: boolean;
}

/** Whether a view freezes a field: the primary field always is, the others when the view pins them. */
export function isPinned(doc: BaseDoc, view: ViewDef, fieldId: string): boolean {
  return fieldId === doc.primaryField || view.fields.some((v) => v.id === fieldId && v.pinned === true);
}

/** The fields of a grid in column order: the frozen ones first, each group in schema order. */
export function gridFieldOrder(doc: BaseDoc, view: ViewDef, fields: FieldDef[]): FieldDef[] {
  const pinned = fields.filter((f) => isPinned(doc, view, f.id));
  return [...pinned, ...fields.filter((f) => !isPinned(doc, view, f.id))];
}

/** The columns, with live widths (a column being resized) over the view's saved ones. */
export function buildColumns(doc: BaseDoc, view: ViewDef, fields: FieldDef[], live: Record<string, number> = {}): Column[] {
  let left = NUMBER_COL;
  const columns = fields.map((field, i): Column => {
    const saved = view.fields.find((v) => v.id === field.id);
    const width = live[field.id] ?? saved?.width ?? defaultColumnWidth(field, i === 0);
    const pinned = i === 0 || isPinned(doc, view, field.id);
    const column = { field, width, pinned, left, edge: false, wrap: saved?.wrap === true };
    if (pinned) left += width;
    return column;
  });
  // Frozen columns are the leading run; a pinned field never sits after an unpinned one (gridFieldOrder sees to it).
  let lastPinned = -1;
  for (let i = 0; i < columns.length && columns[i]?.pinned; i++) lastPinned = i;
  return columns.map((c, i) => ({ ...c, pinned: i <= lastPinned, edge: i === lastPinned }));
}

/** The left edge of a column in the scrolled content (not the sticky offset). */
export function columnOffset(columns: Column[], index: number): number {
  return NUMBER_COL + columns.slice(0, index).reduce((n, c) => n + c.width, 0);
}

/** The sticky style of a frozen column. */
export function frozenStyle(column: Column): CSSProperties | undefined {
  return column.pinned ? { position: 'sticky', left: column.left } : undefined;
}
