/**
 * @file tableOps.test.ts
 * @description Tests the table edits: pasting and clearing ranges of cells, tables from pasted data, columns and rows with their settings,
 * and which tables fill the text column.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/commands.clipboard.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- the tests read untyped Slate nodes */
import { describe, expect, it } from 'vitest';
import { createEditor, Transforms, type BaseEditor } from 'slate';
import type { ClipboardGrid } from '@/lib/table/clipboard';
import type { TableElement } from '../types';
import { clearCellRange } from './helpers';
import { buildTable, deleteColumn, duplicateColumn, duplicateRow, insertColumn, pasteGrid as paste, setColumnEntry, tableFitsColumn, tableFromGrid } from './tableOps';

function setup(rows = 3, columns = 3): BaseEditor {
  const table = buildTable({ rows, columns });
  table.children.forEach((row: any, r) =>
    row.children.forEach((cell: any, c: number) => {
      cell.children = [{ text: `${r}${c}` }];
    }),
  );
  const slate = createEditor();
  slate.children = [table as any];
  return slate;
}

const tableOf = (slate: BaseEditor) => slate.children[0] as unknown as TableElement;

const texts = (slate: BaseEditor) =>
  (tableOf(slate).children as any[]).map((row) =>
    row.children.map((cell: any) => cell.children.map((t: any) => t.text).join(''))
  );

const grid = (rows: string[][], extra: Partial<ClipboardGrid> = {}): ClipboardGrid => ({
  cells: rows.map((row) => row.map((text) => ({ text }))),
  fromDrift: false,
  ...extra,
});

const rect = (top: number, left: number, bottom = top, right = left) => ({ tablePath: [0], top, left, bottom, right });

describe('pasteGrid', () => {
  it('pastes a grid at the target cell', () => {
    const slate = setup();
    paste(slate, grid([['a', 'b'], ['c', 'd']]), rect(0, 1));
    expect(texts(slate)).toEqual([
      ['00', 'a', 'b'],
      ['10', 'c', 'd'],
      ['20', '21', '22'],
    ]);
  });

  it('adds rows and columns when the grid runs past the edge', () => {
    const slate = setup();
    // The path of the last pasted cell comes back, for the caret.
    expect(paste(slate, grid([['a', 'b'], ['c', 'd']]), rect(2, 2))).toEqual([0, 3, 3]);
    expect(texts(slate)).toEqual([
      ['00', '01', '02', ''],
      ['10', '11', '12', ''],
      ['20', '21', 'a', 'b'],
      ['', '', 'c', 'd'],
    ]);
  });

  it('repeats a grid that fits the selected range evenly', () => {
    const slate = setup();
    paste(slate, grid([['x']]), rect(0, 0, 1, 2));
    expect(texts(slate)).toEqual([
      ['x', 'x', 'x'],
      ['x', 'x', 'x'],
      ['20', '21', '22'],
    ]);
  });

  it('pastes at the top-left when the grid does not fit the range evenly', () => {
    const slate = setup();
    paste(slate, grid([['a', 'b']]), rect(0, 0, 1, 2));
    expect(texts(slate)[0]).toEqual(['a', 'b', '02']);
    expect(texts(slate)[1]).toEqual(['10', '11', '12']);
  });

  it('carries cell colors from our own tables', () => {
    const slate = setup();
    const source = grid([['1', '2']], { fromDrift: true });
    const firstCell = source.cells[0]?.[0];
    if (firstCell) firstCell.backgroundColor = 'red';

    paste(slate, source, rect(0, 2));

    const table = tableOf(slate);
    expect((table.children[0] as any).children[2].props.backgroundColor).toBe('red');
  });

  it('leaves formatting alone for data from other apps', () => {
    const slate = setup();
    Transforms.setNodes(slate, { props: { width: 200, asHeader: false, backgroundColor: 'green' } } as any, {
      at: [0, 0, 0],
    });
    paste(slate, grid([['new']]), rect(0, 0));
    expect((tableOf(slate).children[0] as any).children[0].props.backgroundColor).toBe('green');
  });
});

describe('clearCellRange', () => {
  it('empties the range without changing the table shape', () => {
    const slate = setup();
    clearCellRange(slate, rect(0, 0, 1, 1));
    expect(texts(slate)).toEqual([
      ['', '', '02'],
      ['', '', '12'],
      ['20', '21', '22'],
    ]);
  });
});

describe('tableFromGrid', () => {
  it('turns a header row from another app into the header row', () => {
    const table = tableFromGrid(grid([['Item', 'Qty'], ['Apples', '3'], ['Pears', '5']], { hasHeaderRow: true }));
    expect(table.props?.headerRow).toBe(true);
    expect(table.children).toHaveLength(3);
    expect((table.children[0] as any).children.map((cell: any) => cell.props.asHeader)).toEqual([true, true]);
    expect((table.children[2] as any).children[0].children[0].text).toBe('Pears');
  });

  it('keeps pasted values as typed', () => {
    const slate = setup();
    paste(slate, grid([['Rent', '€1,250.00', '31-01-2025']]), rect(0, 0));
    expect(texts(slate)[0]).toEqual(['Rent', '€1,250.00', '31-01-2025']);
  });
});

describe('columns and rows', () => {
  it('moves alignment and colors along with their column', () => {
    const slate = setup();
    setColumnEntry(slate, [0], 'columnAlignments', 1, 'center');
    setColumnEntry(slate, [0], 'columnBackgroundColors', 1, 'blue');
    insertColumn(slate, [0, 0, 0], 'before');
    expect(tableOf(slate).props?.columnAlignments).toEqual({ 2: 'center' });
    expect(tableOf(slate).props?.columnBackgroundColors).toEqual({ 2: 'blue' });
    deleteColumn(slate, [0, 0, 0]);
    expect(tableOf(slate).props?.columnAlignments).toEqual({ 1: 'center' });
  });

  it('duplicates a row and a column with new ids', () => {
    const slate = setup();
    duplicateRow(slate, [0, 1, 0]);
    expect(texts(slate)[1]).toEqual(texts(slate)[2]);
    const rows = tableOf(slate).children as any[];
    expect(rows[1].id).not.toBe(rows[2].id);
    expect(rows[1].children[0].id).not.toBe(rows[2].children[0].id);

    duplicateColumn(slate, [0, 0, 1]);
    expect(texts(slate)[0]).toEqual(['00', '01', '01', '02']);
  });
});

describe('tableFitsColumn', () => {
  it('fills the column for a new table of up to four columns', () => {
    expect(tableFitsColumn(buildTable({ rows: 2, columns: 3 }))).toBe(true);
    expect(tableFitsColumn(buildTable({ rows: 2, columns: 4 }))).toBe(true);
  });

  it('keeps the widths of a table with more columns, which is meant to scroll', () => {
    expect(tableFitsColumn(buildTable({ rows: 2, columns: 5 }))).toBe(false);
    expect(tableFitsColumn(buildTable({ rows: 2, columns: 9 }))).toBe(false);
  });

  it('keeps the widths once a column was resized', () => {
    const table = buildTable({ rows: 2, columns: 3 });
    const first = (table.children[0] as unknown as { children: Array<{ props: { width?: number } }> }).children[0];
    if (first) first.props.width = 320;
    expect(tableFitsColumn(table)).toBe(false);
  });
});
