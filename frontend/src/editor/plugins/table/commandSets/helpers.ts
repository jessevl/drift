/**
 * @file helpers.ts
 * @description Slate helpers of the table: element guards, path lookups, column property shifting, fresh rows and
 * cells, emptying cells. They work on any Slate editor that holds a table (in a page it sits
 * inside its block, at `[block, 0]`).
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/commands.ts
 * Used by: tableOps, page-editor's table block.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- Slate interop: elements, nodes and operations are loosely typed */
import { Editor, Element, Node, Path, Transforms, type BaseEditor, type Location } from 'slate';
import { newId } from '@/page-editor/ids';
import type { TableCellElement, TableElement, TableRowElement } from '../types';
import type { CellRect } from '@/lib/table/cellRange';

const isType = (type: string) => (n: unknown) => Element.isElement(n) && (n as { type?: unknown }).type === type;

export const isTable = isType('table') as (n: unknown) => n is TableElement;
export const isTableRow = isType('table-row') as (n: unknown) => n is TableRowElement;
export const isTableCell = isType('table-data-cell') as (n: unknown) => n is TableCellElement;

/** The entry of the nearest element of a kind at or above `at`; a path that points straight at one counts. */
const entryOf = <T>(match: (n: unknown) => n is T) => (slate: BaseEditor, at: Location): [T, Path] | null => {
  const above = Editor.above(slate, { at, match });
  if (above) return [above[0] as unknown as T, above[1]];
  if (!Path.isPath(at)) return null;
  try {
    const [node] = Editor.node(slate, at);
    return match(node) ? [node, at] : null;
  } catch {
    return null;
  }
};

/** The table that holds `at` (a path straight at a table counts), else the editor's root table at `[0]`; null when there is none. */
export const getTableEntry = (slate: BaseEditor, at?: Location): [TableElement, Path] | null => {
  try {
    const held = at ? entryOf(isTable)(slate, at) : null;
    if (held) return held;
    const [node, path] = Editor.node(slate, [0]);
    return isTable(node) ? [node, path] : null;
  } catch {
    return null;
  }
};

export const getRowEntry = entryOf(isTableRow);
export const getCellEntry = entryOf(isTableCell);

/** A change to the columns that the table's per-column props must follow. */
export type ColumnChange = { kind: 'insert'; index: number } | { kind: 'delete'; index: number } | { kind: 'move'; from: number; to: number };

/** The new position of a column after the change, or null when the change removes it. */
const reindex = (idx: number, change: ColumnChange): number | null => {
  switch (change.kind) {
    case 'insert':
      return idx >= change.index ? idx + 1 : idx;
    case 'delete':
      return idx === change.index ? null : idx > change.index ? idx - 1 : idx;
    case 'move':
      if (idx === change.from) return change.to;
      if (change.from < change.to && idx > change.from && idx <= change.to) return idx - 1;
      if (change.from > change.to && idx >= change.to && idx < change.from) return idx + 1;
      return idx;
  }
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The table props after a column insert, delete or move. Every prop that is a record keyed by column position
 * (colors, alignments, and the keyed settings an older table may still carry) follows its column, so a table that is
 * later converted to a database still lines up. A record naming one column (`columnIndex`) follows it too and is
 * dropped when that column is deleted.
 */
export const reindexColumnProps = <P extends object>(props: P | undefined, change: ColumnChange): P => {
  const out: Record<string, unknown> = { ...props };
  for (const [key, value] of Object.entries(out)) {
    if (!isPlainRecord(value)) continue;
    const keys = Object.keys(value);
    if (keys.length > 0 && keys.every((k) => /^[0-9]+$/.test(k))) {
      const moved: Record<string, unknown> = {};
      for (const k of keys) {
        const next = reindex(Number(k), change);
        if (next !== null) moved[next] = value[k];
      }
      out[key] = moved;
    } else if (typeof value.columnIndex === 'number') {
      const next = reindex(value.columnIndex, change);
      if (next === null) delete out[key];
      else out[key] = { ...value, columnIndex: next };
    }
  }
  return out as P;
};

/** A copy of a node with fresh ids on it and every element below it, for duplicating a row or a cell. */
export const cloneWithNewIds = <T>(node: T): T => {
  const copy = JSON.parse(JSON.stringify(node)) as T;
  const refresh = (n: unknown) => {
    if (typeof n !== 'object' || n === null) return;
    const record = n as { id?: unknown; children?: unknown };
    if (typeof record.id === 'string') record.id = newId();
    if (Array.isArray(record.children)) record.children.forEach(refresh);
  };
  refresh(copy);
  return copy;
};

export const createEmptyCell = (width = 200): TableCellElement => ({
  id: newId(),
  type: 'table-data-cell',
  children: [{ text: '' }],
  props: { width, asHeader: false, backgroundColor: null },
});

export const createEmptyRow = (numCells: number, cellWidth = 200): TableRowElement => ({
  id: newId(),
  type: 'table-row',
  children: Array.from({ length: numCells }, () => createEmptyCell(cellWidth)) as any,
  props: { backgroundColor: null },
});

/** Replaces everything in a cell with one plain text node. */
export const replaceCellText = (slate: BaseEditor, cellPath: Path, text: string) => {
  const cell = Node.get(slate, cellPath) as Element;
  for (let i = cell.children.length - 1; i >= 0; i--) {
    Transforms.removeNodes(slate, { at: [...cellPath, i] });
  }
  Transforms.insertNodes(slate, { text } as any, { at: [...cellPath, 0] });
};

/** Empties every cell in a rectangle and puts the caret in its top-left cell. */
export const clearCellRange = (slate: BaseEditor, target: CellRect) => {
  Editor.withoutNormalizing(slate, () => {
    for (let r = target.top; r <= target.bottom; r++) {
      for (let c = target.left; c <= target.right; c++) {
        const cellPath = [...target.tablePath, r, c];
        if (Node.has(slate, cellPath)) replaceCellText(slate, cellPath, '');
      }
    }
  });

  try {
    Transforms.select(slate, Editor.start(slate, [...target.tablePath, target.top, target.left]));
  } catch {
    // no-op
  }
};

/** Sets the table props at the given path. */
export const setTableProps = (slate: BaseEditor, tablePath: Path, propsUpdate: Partial<TableElement['props']>) => {
  Transforms.setNodes(slate, { props: propsUpdate } as any, { at: tablePath, match: isTable });
};
