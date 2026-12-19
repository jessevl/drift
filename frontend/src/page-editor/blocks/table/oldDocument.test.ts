/**
 * @file oldDocument.test.ts
 * @description A page with an older table (typed columns, a filter, a sort, totals, column names) opens as a simple table without data loss: every cell's text is intact, the stored props are kept through normalizing and through row and column edits, the banner has something to say, and converting it gives the base the old table described.
 */
import { describe, expect, it } from 'vitest';
import { Node, type Editor } from 'slate';
import oldDocument from '@/editor/plugins/table/testdata/oldAdvancedTable.json';
import { deleteColumn, duplicateRow, insertColumn, toggleTableSwitch } from '@/editor/plugins/table/commandSets/tableOps';
import type { TableElement } from '@/editor/plugins/table/types';
import { databaseFeatures, tableToBase } from '@/lib/table/tableToBase';
import type { BlockMap } from '../../adapter';
import { cellTexts, editorOf } from './testTable';

/** The stored table element, deep-copied so a test cannot change the fixture. */
const storedTable = () => JSON.parse(JSON.stringify(oldDocument['old-table-block'].value[0])) as TableElement;

/** Where the table element is in the opened page: in the wrapper of the page's table block. */
const TABLE = [Object.values(oldDocument).sort((a, b) => a.meta.order - b.meta.order).findIndex((block) => block.id === 'old-table-block'), 0] as const satisfies readonly number[] as unknown as [number, number];

/** The old page in the page editor, with `table` as its table. */
function open(table: TableElement = storedTable()): Editor {
  return editorOf({ ...oldDocument, 'old-table-block': { ...oldDocument['old-table-block'], value: [table] } } as unknown as BlockMap);
}

const tableOf = (editor: Editor) => Node.get(editor, TABLE) as unknown as TableElement;
const propsOf = (editor: Editor) => tableOf(editor).props as Record<string, unknown>;

describe('opening a page saved by the advanced table', () => {
  it('keeps every cell and every stored prop through normalizing', () => {
    const editor = open();
    expect(tableOf(editor)).toEqual(storedTable());
    expect(cellTexts(editor, TABLE[0])).toEqual([
      ['Figs', '8', 'Open'],
      ['Apples', '5', 'Open'],
      ['Plums', '3', 'Done'],
      ['Pears', '1', 'Done'],
    ]);
  });

  it('is recognised as a table that used database features', () => {
    const features = databaseFeatures(storedTable());
    expect(features).toMatchObject({ typedColumns: true, filtered: true, sorted: true, totals: true, columnNames: true, any: true });
  });

  it('follows its stored settings when columns are inserted, moved and deleted', () => {
    const editor = open();
    insertColumn(editor, [...TABLE, 0, 0], 'before');
    let props = propsOf(editor);
    expect(props.columnTypes).toEqual({ 1: 'text', 2: 'number', 3: 'select' });
    expect(props.columnNames).toEqual({ 1: 'Item', 2: 'Qty', 3: 'State' });
    expect(props.sortInfo).toEqual({ columnIndex: 2, direction: 'desc' });
    expect(props.columnFilters).toEqual({ 2: { type: 'number', operator: 'gte', value: '2' } });
    expect(props.alternatingRows).toBe(true);

    deleteColumn(editor, [...TABLE, 0, 2]);
    props = propsOf(editor);
    expect(props.columnTypes).toEqual({ 1: 'text', 2: 'select' });
    expect(props.sortInfo).toBeUndefined();
    expect(props.columnFilters).toEqual({});
    expect(cellTexts(editor, TABLE[0])[0]).toEqual(['', 'Figs', 'Open']);
  });

  it('can still be edited as a simple table', () => {
    const editor = open();
    duplicateRow(editor, [...TABLE, 1, 0]);
    toggleTableSwitch(editor, TABLE, 'headerRow');
    expect(cellTexts(editor, TABLE[0]).map((row) => row[0])).toEqual(['Figs', 'Apples', 'Apples', 'Plums', 'Pears']);
    expect(propsOf(editor).headerRow).toBe(true);
    expect(propsOf(editor).showCalculationRow).toBe(true);
  });

  it('converts to the base the old table described, with all four rows', () => {
    const result = tableToBase(storedTable());
    expect(result.fields.map((f) => [f.name, f.type])).toEqual([['Item', 'text'], ['Qty', 'number'], ['State', 'select']]);
    expect(result.rows).toHaveLength(4);
    const view = Object.values(result.doc.views)[0];
    expect(view?.filter).toEqual({ all: [{ field: result.fields[1]?.id, op: 'gte', value: 2 }] });
    expect(view?.sorts).toEqual([{ field: result.fields[1]?.id, dir: 'desc' }]);
    expect(view?.fields[1]?.aggregate).toBe('sum');
    expect(view?.fields.map((f) => f.width)).toEqual([220, 90, 140]);
  });

  it('opens a table whose first row was marked as header cells with the header row option on', () => {
    const table = storedTable();
    const firstRow = table.children[0] as unknown as { children: { props: { asHeader: boolean } }[] };
    firstRow.children.forEach((cell) => { cell.props.asHeader = true; });
    const editor = open(table);
    expect(propsOf(editor).headerRow).toBe(true);
    expect(cellTexts(editor, TABLE[0])[0]).toEqual(['Figs', '8', 'Open']);
  });
});
