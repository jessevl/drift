/**
 * @file layerMove.ts
 * @description The pure part of moving a calendar event to another layer: whether a layer's date field takes a move (a read-only or computed field refuses, with the reason), the value the target field gets (a date-only field drops the time of day, a field with times keeps the value as it is), and the cells one move writes (the target gets the value, the source is cleared), so the view writes both in one undo step.
 * Used by: the calendar view, its layer legend and event menu, and their tests.
 */
import type { BaseRow, CellValue, FieldDef } from '@/items/bases/types';
import { cellOf } from '@/items/bases/evaluate';

const DATE = /^\d{4}-\d{2}-\d{2}/;

/** Why a layer's field takes no written dates, or null when it does. Layers are date fields; a stale view setting can still name a formula or another computed field. */
export function layerRefusal(field: FieldDef): string | null {
  if (field.type !== 'date') return `${field.name} is computed`;
  if (field.readOnly) return `${field.name} is read-only`;
  return null;
}

/** Why an event cannot move from the `from` layer to the `to` layer, or null when it can. The source is cleared, so it must take writes too. */
export function layerMoveRefusal(from: FieldDef, to: FieldDef): string | null {
  if (from.id === to.id) return `Already in ${to.name}`;
  return layerRefusal(from) ?? layerRefusal(to);
}

/** Keeps only the day of a date string; other text is left as it is. */
const dayOf = (raw: unknown): unknown => (typeof raw === 'string' && DATE.test(raw) ? raw.slice(0, 10) : raw);

/**
 * A date cell in the shape the target field keeps. A field without times gets the days only (a range within one day
 * becomes a single date); a field with times takes the value as it is, a date alone staying an all-day event rather
 * than gaining an invented time. Ranges stay ranges.
 */
export function layerValueFor(value: unknown, target: FieldDef): CellValue {
  if (value === undefined || value === null || value === '') return null;
  if (target.config.time === true) return value;
  if (typeof value === 'string') return dayOf(value);
  if (typeof value === 'object' && !Array.isArray(value)) {
    const { start, end } = value as { start?: unknown; end?: unknown };
    const s = dayOf(start);
    const e = dayOf(end);
    if (typeof s !== 'string') return value;
    if (typeof e !== 'string' || e === '' || e === s) return s;
    return { start: s, end: e };
  }
  return value;
}

/** Whether a row has a date in a layer to move (an unscheduled row has none). */
export function hasLayerValue(row: BaseRow, field: FieldDef): boolean {
  const value = cellOf(row, field);
  return value !== undefined && value !== null && value !== '';
}

/**
 * The cells one move writes: the target field gets the source's value in its own shape (or `value`, already placed
 * on a day the event was dropped on) and the source field is cleared.
 */
export function layerMoveCells(row: BaseRow, from: FieldDef, to: FieldDef, value: unknown = cellOf(row, from)): Record<string, CellValue> {
  return { [to.id]: layerValueFor(value, to), [from.id]: null };
}

/** The other layer of a calendar that shows exactly two, the one a Shift-drop writes; null for one layer or more than two. */
export function otherLayer(count: number, layer: number): number | null {
  return count === 2 ? 1 - layer : null;
}
