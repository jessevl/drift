/**
 * @file computedCells.ts
 * @description Filters, sort keys and group keys of computed fields (formula, lookup, rollup) by their result type, on the device: the client twin of the server's computedOp (backend/internal/bases/filter.go). A number filters like a number, a date like a date, a boolean like a checkbox, a list by the text of its items and anything else as text; an error cell is not empty and matches no other condition.
 * Used by: the view evaluator (evaluate.ts).
 */
import { resultTypeOf } from './resultTypes';
import type { BaseDoc, FieldDef } from './types';

const isError = (v: unknown): boolean => typeof v === 'object' && v !== null && !Array.isArray(v) && typeof (v as { $error?: unknown }).$error === 'string';

/** How a leaf condition on a computed cell is decided: by the evaluator for the cell's kind, or here. */
export type ComputedMatch = { kind: 'number' | 'date' | 'checkbox' | 'text' } | { kind: 'done'; result: boolean };

/** Decides a condition on a computed cell, or names the kind of field it is matched like. */
export function matchComputed(doc: BaseDoc, field: FieldDef, cell: unknown, op: string, value: unknown): ComputedMatch {
  if (isError(cell)) return { kind: 'done', result: op === 'isNotEmpty' };
  switch (resultTypeOf(doc, field)) {
    case 'number':
      return { kind: 'number' };
    case 'date':
      return { kind: 'date' };
    case 'boolean':
      return { kind: 'checkbox' };
    case 'list': {
      const items = Array.isArray(cell) ? cell : [];
      const target = String(value ?? '').toLowerCase();
      const has = items.some((item) => String(item ?? '').toLowerCase().includes(target));
      switch (op) {
        case 'isEmpty':
          return { kind: 'done', result: items.length === 0 };
        case 'isNotEmpty':
          return { kind: 'done', result: items.length > 0 };
        case 'contains':
          return { kind: 'done', result: has };
        case 'notContains':
          return { kind: 'done', result: !has };
      }
      return { kind: 'done', result: true };
    }
  }
  return { kind: 'text' };
}

/** The sort key of a computed cell: numbers as they are, dates by their start, errors after the values (as SQLite orders the stored error text). */
export function computedSortKey(doc: BaseDoc, field: FieldDef, cell: unknown): string | number | null | undefined {
  const rt = resultTypeOf(doc, field);
  if (isError(cell)) return rt === 'date' ? null : JSON.stringify(cell);
  if (rt === 'date' && typeof cell === 'object' && cell !== null && typeof (cell as { start?: unknown }).start === 'string') return (cell as { start: string }).start;
  return undefined;
}

/** The group keys of a computed cell when its result type decides them: one per item of a list. */
export function computedGroupKeys(doc: BaseDoc, field: FieldDef, cell: unknown): string[] | undefined {
  if (resultTypeOf(doc, field) !== 'list' || isError(cell)) return undefined;
  const items = Array.isArray(cell) ? cell : [];
  return items.length === 0 ? [''] : items.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
}
