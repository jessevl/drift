/**
 * @file gridKeys.ts
 * @description The grid's keyboard, as a spreadsheet's: arrows move (Shift extends, ⌘ jumps to the edge of the filled block), Tab and Enter step (Tab on the last cell adds a row), an arrow in an editor opened by typing saves and steps, Enter or F2 opens the editor (editable.ts has the rule), Escape lets go of the selection, Delete clears, ⌘Z and ⇧⌘Z undo and redo, ⌘A selects all, ⌘D and ⌘R fill down and right, ⌘F opens find, Space toggles a checkbox, the Menu key opens the row menu, and typing starts editing.
 * Used by: the grid.
 */
import type { KeyboardEvent } from 'react';
import { cellOf } from '@/items/bases/evaluate';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { clearRange, mergeChanges } from './clipboard';
import { isEditable, isTypable } from './editable';
import { fillDown, fillRight } from './fill';
import type { Editing } from './GridRow';
import { escape, move, rangeOf, rangesOf, type MoveKey, type Selection } from './selection';
import type { RowActions } from './useRowActions';

const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
const MOVE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', 'Enter', 'Home', 'End', 'PageUp', 'PageDown']);

export interface KeyContext {
  sel: Selection | null;
  editing: Editing | null;
  rows: BaseRow[];
  fields: FieldDef[];
  byId: Map<string, BaseRow>;
  readOnly: boolean;
  actions: RowActions;
  /** Rows a page key moves. */
  page: number;
  select: (next: Selection) => void;
  clear: () => void;
  startEdit: (row: number, col: number, seed?: string) => void;
  stopEdit: () => void;
  /** Adds a row after the last one and selects it in that column; absent where the grid cannot (read-only, windowed). */
  appendRow?: (col: number) => void;
  focusGrid: () => void;
  openRowMenu: (ids: string[]) => void;
  openFind: () => void;
}

const hasValue = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);

export function onGridKey(event: KeyboardEvent<HTMLElement>, k: KeyContext): void {
  const { sel, editing, rows, fields, readOnly, actions, byId } = k;
  const mod = event.metaKey || event.ctrlKey;
  if (mod && !event.shiftKey && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    k.openFind();
    return;
  }
  if (!sel) return;
  if (!editing && (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))) {
    event.preventDefault();
    const range = rangeOf(sel);
    k.openRowMenu(rows.slice(range.top, range.bottom + 1).map((row) => row.id));
    return;
  }
  // Tab on the last cell of the last row adds a row, as in a spreadsheet's table.
  const appends = event.key === 'Tab' && !event.shiftKey && k.appendRow !== undefined && sel.focus.row === rows.length - 1 && sel.focus.col === fields.length - 1;
  if (editing) {
    // The editor commits on Enter and Tab, and on an arrow when it was opened by typing (it then prevents the arrow's
    // default, which tells the two apart); the selection then steps on.
    if (event.key === 'Enter' || event.key === 'Tab' || (ARROWS.has(event.key) && event.defaultPrevented)) {
      const next = move(sel, event.key as MoveKey, { shift: event.shiftKey, rows: rows.length, cols: fields.length });
      queueMicrotask(() => {
        k.stopEdit();
        if (appends) k.appendRow?.(0);
        else k.select(next);
        k.focusGrid();
      });
      if (event.key === 'Tab') event.preventDefault();
    }
    return;
  }
  if (appends) {
    event.preventDefault();
    k.appendRow?.(0);
    return;
  }
  const { row, col } = sel.focus;
  const f = fields[col];
  const r = rows[row];
  if (event.key === 'Enter' && !event.shiftKey && !mod && f && !readOnly && isEditable(f)) {
    event.preventDefault();
    k.startEdit(row, col);
  } else if (MOVE_KEYS.has(event.key)) {
    event.preventDefault();
    const filled = (ri: number, ci: number) => {
      const rr = rows[ri];
      const ff = fields[ci];
      return rr !== undefined && ff !== undefined && hasValue(cellOf(rr, ff));
    };
    k.select(move(sel, event.key as MoveKey, { shift: event.shiftKey, rows: rows.length, cols: fields.length, ctrl: mod, page: k.page, filled }));
  } else if (event.key === 'Escape') {
    event.preventDefault();
    const next = escape(sel);
    if (next) k.select(next);
    else k.clear();
  } else if (mod && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) actions.redo();
    else actions.undo();
  } else if (mod && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    actions.redo();
  } else if (mod && event.key.toLowerCase() === 'a') {
    event.preventDefault();
    k.select({ anchor: { row: 0, col: 0 }, focus: { row: rows.length - 1, col: fields.length - 1 } });
  } else if (mod && (event.key.toLowerCase() === 'd' || event.key.toLowerCase() === 'r') && !readOnly) {
    event.preventDefault();
    const down = event.key.toLowerCase() === 'd';
    const changes = mergeChanges(rangesOf(sel).map((range) => (down ? fillDown(rows, fields, range) : fillRight(rows, fields, range))));
    actions.setCells(changes, byId, down ? 'Fill down' : 'Fill right');
  } else if (event.key === 'F2') {
    event.preventDefault();
    k.startEdit(row, col);
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault();
    if (readOnly) return;
    actions.setCells(mergeChanges(rangesOf(sel).map((range) => clearRange(rows, fields, range))), byId, 'Clear cells');
  } else if (event.key === ' ' && f?.type === 'checkbox' && !readOnly && !f.readOnly && r) {
    event.preventDefault();
    actions.setCells({ [r.id]: { [f.id]: r.data[f.id] === true ? false : true } }, byId);
  } else if (!mod && !event.altKey && event.key.length === 1 && f && !readOnly && isTypable(f)) {
    event.preventDefault();
    k.startEdit(row, col, event.key);
  }
}
