/**
 * @file gridModels.test.ts
 * @description The grid's newer pure parts: several ranges and data-block jumps in the selection, frozen-column geometry, find and replace, the undo history over the document with collaborator checks, the paste toast, and the status bar's sums over every numeric column.
 */
import { describe, expect, it } from 'vitest';
import { readBaseDoc, type BaseRow, type FieldDef, type ViewDef } from '@/items/bases/types';
import { selectionSummary } from '../statusSummary';
import { buildColumns, gridFieldOrder, NUMBER_COL } from './columns';
import { findMatches, replaceIn, stepMatch } from './find';
import { pasteMessage } from './gridPaste';
import { addRange, contains, edgeOf, escape, extendRows, move, rangesOf, single } from './selection';
import { UndoStack, applyDocPatches, diffDoc, staleCells, withoutCells } from './undo';

const doc = readBaseDoc(
  JSON.stringify({
    version: 1,
    primaryField: 'f_name',
    fieldOrder: ['f_name', 'f_qty', 'f_price', 'f_note'],
    fields: {
      f_name: { id: 'f_name', name: 'Name', type: 'text' },
      f_qty: { id: 'f_qty', name: 'Qty', type: 'number' },
      f_price: { id: 'f_price', name: 'Price', type: 'number', config: { format: 'currency', currency: 'EUR' } },
      f_note: { id: 'f_note', name: 'Note', type: 'longText' },
    },
    views: { v1: { id: 'v1', name: 'Grid', type: 'grid', fields: [{ id: 'f_note', pinned: true, wrap: true, width: 300 }] } },
  }),
);
const fields: FieldDef[] = doc.fieldOrder.map((id) => doc.fields[id] as FieldDef);
const view = doc.views.v1 as ViewDef;
const mkRow = (i: number, data: Record<string, unknown>): BaseRow => ({
  id: `row${i}`, base: 'b', workspace: 'w', order: `V${i}`, parentRow: '', data, calc: {}, hlc: {}, seq: i, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '',
});

describe('selection with several ranges', () => {
  it('adds ranges with ⌘-click and keeps them while the focus moves with Shift', () => {
    const sel = addRange({ anchor: { row: 0, col: 0 }, focus: { row: 1, col: 1 } }, 4, 2);
    expect(rangesOf(sel)).toEqual([{ top: 0, bottom: 1, left: 0, right: 1 }, { top: 4, bottom: 4, left: 2, right: 2 }]);
    expect(contains(sel, 1, 1)).toBe(true);
    expect(contains(sel, 4, 2)).toBe(true);
    expect(contains(sel, 3, 2)).toBe(false);
    const extended = move(sel, 'ArrowDown', { shift: true, rows: 10, cols: 4 });
    expect(rangesOf(extended)).toHaveLength(2);
    expect(move(sel, 'ArrowDown', { shift: false, rows: 10, cols: 4 }).extra).toBeUndefined();
  });

  it('jumps to the edge of the filled block as a spreadsheet does', () => {
    const filled = [true, true, true, false, false, true, true, false];
    const at = (i: number) => filled[i] === true;
    expect(edgeOf(0, 1, 8, at)).toBe(2); // to the end of the block
    expect(edgeOf(2, 1, 8, at)).toBe(5); // over the gap to the next block
    expect(edgeOf(6, 1, 8, at)).toBe(7); // no more data: the grid edge
    expect(edgeOf(5, -1, 8, at)).toBe(2);
    const grid = (r: number, c: number) => c === 0 && at(r);
    expect(move(single(0, 0), 'ArrowDown', { shift: false, rows: 8, cols: 2, ctrl: true, filled: grid }).focus).toEqual({ row: 2, col: 0 });
  });

  it('extends whole rows with Shift on a row header and lets go with Escape', () => {
    expect(rangesOf(extendRows(single(2, 1), 5, 4))).toEqual([{ top: 2, bottom: 5, left: 0, right: 3 }]);
    expect(escape({ anchor: { row: 0, col: 0 }, focus: { row: 2, col: 1 } })).toEqual(single(2, 1));
    expect(escape(single(2, 1))).toBeNull();
  });
});

describe('frozen columns', () => {
  it('puts pinned fields first and gives them sticky offsets, the last with the edge', () => {
    const ordered = gridFieldOrder(doc, view, fields);
    expect(ordered.map((f) => f.id)).toEqual(['f_name', 'f_note', 'f_qty', 'f_price']);
    const columns = buildColumns(doc, view, ordered);
    expect(columns.map((c) => [c.pinned, c.left, c.edge, c.wrap])).toEqual([
      [true, NUMBER_COL, false, false],
      [true, NUMBER_COL + 192, true, true],
      [false, NUMBER_COL + 492, false, false],
      [false, NUMBER_COL + 492, false, false],
    ]);
  });
});

describe('find and replace', () => {
  const rows = [mkRow(0, { f_name: 'Apple pie', f_qty: 12 }), mkRow(1, { f_name: 'Pear', f_note: 'apple sauce' }), mkRow(2, { f_name: 'Plum', f_qty: 120 })];

  it('finds shown text in reading order, in one field or all', () => {
    expect(findMatches(rows, fields, 'APPLE')).toEqual([{ row: 0, col: 0 }, { row: 1, col: 3 }]);
    expect(findMatches(rows, fields, 'apple', 'f_note')).toEqual([{ row: 1, col: 3 }]);
    expect(findMatches(rows, fields, '12')).toEqual([{ row: 0, col: 1 }, { row: 2, col: 1 }]);
    expect(findMatches(rows, fields, ' ')).toEqual([]);
  });

  it('steps to the next and previous match from the focus, wrapping', () => {
    const matches = findMatches(rows, fields, 'apple');
    expect(stepMatch(matches, null, 1)).toBe(0);
    expect(stepMatch(matches, { row: 0, col: 0 }, 1)).toBe(1);
    expect(stepMatch(matches, { row: 1, col: 3 }, 1)).toBe(0);
    expect(stepMatch(matches, { row: 0, col: 0 }, -1)).toBe(1);
  });

  it('replaces in text cells only, ignoring case, as one change set', () => {
    const matches = [...findMatches(rows, fields, 'apple'), ...findMatches(rows, fields, '12')];
    expect(replaceIn(rows, fields, matches, 'apple', 'Quince')).toEqual({ row0: { f_name: 'Quince pie' }, row1: { f_note: 'Quince sauce' } });
  });
});

describe('undo over the document', () => {
  it('diffs fields, views and the order, and writes back only what nobody changed since', () => {
    const renamed = { ...doc, fields: { ...doc.fields, f_qty: { ...(doc.fields.f_qty as FieldDef), name: 'Count' } }, fieldOrder: ['f_qty', 'f_name', 'f_price', 'f_note'] };
    const patches = diffDoc(doc, renamed);
    expect(patches.map((p) => `${p.key}${p.id ? `.${p.id}` : ''}`).sort()).toEqual(['fieldOrder', 'fields.f_qty']);
    const undone = applyDocPatches(renamed, patches, 'undo');
    expect(undone.conflicts).toBe(0);
    expect(undone.doc.fields.f_qty?.name).toBe('Qty');
    expect(undone.doc.fieldOrder).toEqual(doc.fieldOrder);
    // A collaborator renamed the field again: undo leaves it and counts the conflict.
    const theirs = { ...renamed, fields: { ...renamed.fields, f_qty: { ...(renamed.fields.f_qty as FieldDef), name: 'Amount' } } };
    const partial = applyDocPatches(theirs, patches, 'undo');
    expect(partial.conflicts).toBe(1);
    expect(partial.doc.fields.f_qty?.name).toBe('Amount');
    expect(partial.doc.fieldOrder).toEqual(doc.fieldOrder);
  });

  it('removes a field the step added and brings back one it deleted', () => {
    const added = { ...doc, fields: { ...doc.fields, f_new: { id: 'f_new', name: 'New', type: 'text' as const, config: {} } }, fieldOrder: [...doc.fieldOrder, 'f_new'] };
    const undone = applyDocPatches(added, diffDoc(doc, added), 'undo').doc;
    expect(undone.fields.f_new).toBeUndefined();
    expect(undone.fieldOrder).toEqual(doc.fieldOrder);
  });

  it('skips cells a collaborator wrote after the step', () => {
    const set = { r1: { f_qty: 1, f_name: 'a' }, r2: { f_qty: 2 } };
    const clocks = new Map<string, Record<string, string>>([['r1', { f_qty: '0002', f_name: '0001' }], ['r2', { f_qty: '0001' }]]);
    const stale = staleCells(set, '0001', clocks);
    expect([...stale]).toEqual(['r1|f_qty']);
    expect(withoutCells(set, stale)).toEqual({ r1: { f_name: 'a' }, r2: { f_qty: 2 } });
    expect(staleCells(set, undefined, clocks).size).toBe(0);
  });

  it('round-trips the stack as data and puts kept steps under new ones', () => {
    const stack = new UndoStack();
    stack.push({ label: 'one', undo: {}, redo: {} });
    const kept = JSON.parse(JSON.stringify(stack.toData())) as ReturnType<UndoStack['toData']>;
    const fresh = new UndoStack();
    fresh.push({ label: 'two', undo: {}, redo: {} });
    fresh.restore(kept);
    expect(fresh.undo()?.label).toBe('two');
    expect(fresh.undo()?.label).toBe('one');
  });
});

describe('paste toast', () => {
  it('says what was skipped, what was added and that text lines were joined', () => {
    expect(pasteMessage({ written: 4, skipped: 0, joinedLines: 0, newRows: [{}, {}] })).toEqual({ error: false, text: 'Pasted 4 cells, adding 2 rows' });
    expect(pasteMessage({ written: 3, skipped: 1, joinedLines: 0, newRows: [] }).error).toBe(true);
    expect(pasteMessage({ written: 1, skipped: 0, joinedLines: 1, newRows: [] }).text).toContain('only Long text keeps line breaks');
  });
});

describe('status bar summary', () => {
  it('sums every numeric column over every range, once per cell', () => {
    const rows = [mkRow(0, { f_qty: 2, f_price: 10 }), mkRow(1, { f_qty: 3, f_price: 20 })];
    const text = selectionSummary([{ rows, fields: fields.slice(0, 3) }, { rows: rows.slice(0, 1), fields: fields.slice(1, 2) }], 'en-US');
    expect(text).toBe('6 cells selected · Sum 35 · Average 8.75');
    expect(selectionSummary([{ rows, fields: fields.slice(2, 3) }], 'en-US')).toBe('2 cells selected · Sum €30.00 · Average €15.00');
    expect(selectionSummary([{ rows: rows.slice(0, 1), fields: fields.slice(1, 2) }])).toBe('');
  });
});
