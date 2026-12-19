/**
 * @file tableKeys.ts
 * @description Keys inside a table: Tab goes on to the next cell (the
 * very last cell adds a row) and Shift+Tab back; Enter moves down a row in the same column (adding a row at the end); the arrows Up
 * and Down move to the same column a row up or down and stay at the table's edges; Cmd/Ctrl+Enter adds a row below (with Shift,
 * above), Cmd/Ctrl+Shift+Right and Left a column, Cmd/Ctrl+Shift+Backspace deletes the row and Cmd/Ctrl+Alt+Backspace the column,
 * Cmd/Ctrl+Shift+H and V switch the header row and column; Cmd/Ctrl+A selects the cell's text, then the whole table as a block.
 * Enter and Tab come through the kernel's hooks (a phone's keyboard sends Enter as input); the rest are navigation and shortcut
 * keys read ahead of the page's own (`keys.keydown`).
 * Used by: the table block (table.tsx).
 */
import { Editor, Path, Range, Transforms } from 'slate';
import { isTableRow } from '@/editor/plugins/table/commandSets/helpers';
import { deleteColumn, deleteRow, insertColumn, insertRow, toggleTableSwitch } from '@/editor/plugins/table/commandSets/tableOps';
import { blockSelectionOf } from '../../ui/blockSelection';
import type { KeyContext } from '../contract';
import { cellEntry } from './shape';

/** Puts the caret at the start (or end) of the cell at `path`; false when there is no such cell. */
function caretIn(editor: Editor, path: Path, edge: 'start' | 'end' = 'start'): boolean {
  try {
    Transforms.select(editor, edge === 'start' ? Editor.start(editor, path) : Editor.end(editor, path));
    return true;
  } catch {
    return false;
  }
}

/** The number of cells of the row at `rowPath`. */
function cellCount(editor: Editor, rowPath: Path): number {
  try {
    const [row] = Editor.node(editor, rowPath);
    return isTableRow(row) ? row.children.length : 0;
  } catch {
    return 0;
  }
}

/** Enter: down a row in the same column, a new row when this is the last. Always taken inside a table. */
export function tableEnter(ctx: KeyContext): boolean {
  const cell = cellEntry(ctx.editor);
  if (!cell) return true;
  const [, cellPath] = cell;
  const rowPath = Path.parent(cellPath);
  const column = cellPath[cellPath.length - 1] ?? 0;
  const below = Path.next(rowPath);
  if (caretIn(ctx.editor, below.concat(column))) return true;
  const made = insertRow(ctx.editor, rowPath, 'after');
  if (made && !caretIn(ctx.editor, made.concat(column))) caretIn(ctx.editor, made);
  return true;
}

/** Tab: the next cell (the next row's first from a row's end; the very last cell adds a row). Shift+Tab: back, staying in the first. */
export function tableTab(ctx: KeyContext, back: boolean): boolean {
  const { editor } = ctx;
  const cell = cellEntry(editor, editor.selection?.focus);
  if (!cell) return true;
  const [, cellPath] = cell;
  const rowPath = Path.parent(cellPath);
  if (back) {
    if ((cellPath[cellPath.length - 1] ?? 0) > 0) caretIn(editor, Path.previous(cellPath), 'end');
    else if ((rowPath[rowPath.length - 1] ?? 0) > 0) {
      const above = Path.previous(rowPath);
      caretIn(editor, above.concat(Math.max(0, cellCount(editor, above) - 1)), 'end');
    }
    return true;
  }
  if (caretIn(editor, Path.next(cellPath)) || caretIn(editor, Path.next(rowPath).concat(0))) return true;
  const made = insertRow(editor, rowPath, 'after');
  if (made) caretIn(editor, made);
  return true;
}

const isMod = (event: KeyboardEvent) => event.metaKey || event.ctrlKey;
const plain = (event: KeyboardEvent) => !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;

/** Navigation and shortcut keys inside a table. True when the key was the table's. */
export function tableKeydown(ctx: KeyContext, event: KeyboardEvent): boolean {
  const { editor } = ctx;
  const { selection } = editor;
  const cell = cellEntry(editor, selection?.anchor);
  // With whole blocks selected the keys are the block selection's (Up and Down step it, a second Cmd/Ctrl+A takes every block).
  if (!selection || !cell || blockSelectionOf(editor).run()) return false;
  const [, cellPath] = cell;
  const tablePath = cellPath.slice(0, -2);
  const key = event.key.toLowerCase();

  // Up and Down: the same column a row up or down (the cell's text selected); at the table's edges the caret stays.
  if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && plain(event)) {
    const rowPath = Path.parent(cellPath);
    const column = cellPath[cellPath.length - 1] ?? 0;
    try {
      const target = (event.key === 'ArrowUp' ? Path.previous(rowPath) : Path.next(rowPath)).concat(column);
      Editor.node(editor, target);
      Transforms.select(editor, target);
    } catch {
      // The first or last row: the caret stays.
    }
    return true;
  }

  // Cmd/Ctrl+A: the cell's text, then (with it selected, or in an empty cell) the table as a whole block.
  if (isMod(event) && !event.shiftKey && !event.altKey && key === 'a') {
    if (Range.isExpanded(selection) || Editor.string(editor, cellPath) === '') blockSelectionOf(editor).select(ctx.block.blockId);
    else Transforms.select(editor, Editor.range(editor, cellPath));
    return true;
  }

  if (!isMod(event)) return false;
  const shortcuts: Array<[boolean, () => void]> = [
    [event.key === 'Enter' && event.shiftKey && !event.altKey, () => insertRowAndGo(editor, cellPath, 'before')],
    [event.key === 'Enter' && !event.shiftKey && !event.altKey, () => insertRowAndGo(editor, cellPath, 'after')],
    [event.key === 'ArrowRight' && event.shiftKey && !event.altKey, () => insertColumnAndGo(editor, cellPath, 'after')],
    [event.key === 'ArrowLeft' && event.shiftKey && !event.altKey, () => insertColumnAndGo(editor, cellPath, 'before')],
    [event.key === 'Backspace' && event.shiftKey && !event.altKey, () => deleteRow(editor, cellPath)],
    [event.key === 'Backspace' && event.altKey && !event.shiftKey, () => deleteColumn(editor, cellPath)],
    [key === 'h' && event.shiftKey && !event.altKey, () => toggleTableSwitch(editor, tablePath, 'headerRow')],
    [key === 'v' && event.shiftKey && !event.altKey, () => toggleTableSwitch(editor, tablePath, 'headerColumn')],
  ];
  const hit = shortcuts.find(([matches]) => matches);
  if (!hit) return false;
  hit[1]();
  return true;
}

function insertRowAndGo(editor: Editor, cellPath: Path, mode: 'before' | 'after'): void {
  const made = insertRow(editor, cellPath, mode);
  if (made) caretIn(editor, made);
}

function insertColumnAndGo(editor: Editor, cellPath: Path, mode: 'before' | 'after'): void {
  // The caret goes to the new column's first cell.
  const first = insertColumn(editor, cellPath, mode);
  if (first) caretIn(editor, first);
}

