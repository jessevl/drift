/**
 * @file grid.test.ts
 * @description The grid's pure parts: selection movement, TSV copy and paste with coercion (a 200 x 10 block), fill down with series, clearing, group layout and the undo stack.
 */
import { describe, expect, it } from 'vitest';
import { readBaseDoc, type BaseRow, type FieldDef } from '@/items/bases/types';
import { clearRange, missingPasteOptions, parseTsv, pasteTsv, toHtml, toTsv } from './clipboard';
import { fillCells, fillDown, fillRight } from './fill';
import { buildLayout, defaultColumnWidth } from './layout';
import { clampSelection, contains, move, rangeOf, selectColumn, selectRow, single } from './selection';
import { UndoStack, cellEdit } from './undo';

const doc = readBaseDoc(
  JSON.stringify({
    version: 1,
    primaryField: 'f_name',
    fieldOrder: ['f_name', 'f_qty', 'f_stat', 'f_auto'],
    fields: {
      f_name: { id: 'f_name', name: 'Name', type: 'text' },
      f_qty: { id: 'f_qty', name: 'Qty', type: 'number' },
      f_stat: { id: 'f_stat', name: 'Status', type: 'status', config: { options: [{ id: 'o1', name: 'To do' }, { id: 'o2', name: 'Done' }] } },
      f_auto: { id: 'f_auto', name: 'No', type: 'autoNumber' },
    },
    views: {},
  }),
);
const fields: FieldDef[] = doc.fieldOrder.map((id) => doc.fields[id] as FieldDef);

const mkRow = (i: number, data: Record<string, unknown> = {}): BaseRow => ({
  id: `row${String(i).padStart(12, '0')}`, base: 'b', workspace: 'w', order: `V${String(i).padStart(5, '0')}`, parentRow: '', data, calc: { f_auto: i }, hlc: {}, seq: i,
  created: '', updated: '', createdBy: '', updatedBy: '', deleted: '',
});
const rows = (n: number) => Array.from({ length: n }, (_, i) => mkRow(i, { f_name: `Row ${i}`, f_qty: i * 2 }));

describe('selection', () => {
  it('moves with arrows, clamps at the edges and extends with shift', () => {
    const o = { shift: false, rows: 5, cols: 3 };
    expect(move(single(0, 0), 'ArrowUp', o)).toEqual(single(0, 0));
    expect(move(single(0, 0), 'ArrowDown', o)).toEqual(single(1, 0));
    expect(move(single(4, 2), 'ArrowRight', o)).toEqual(single(4, 2));
    const extended = move(single(1, 1), 'ArrowDown', { ...o, shift: true });
    expect(rangeOf(extended)).toEqual({ top: 1, bottom: 2, left: 1, right: 1 });
    expect(move(single(1, 1), 'ArrowDown', { ...o, ctrl: true })).toEqual(single(4, 1));
  });

  it('steps with Tab and Enter, wrapping rows', () => {
    const o = { shift: false, rows: 3, cols: 2 };
    expect(move(single(0, 1), 'Tab', o)).toEqual(single(1, 0));
    expect(move(single(1, 0), 'Tab', { ...o, shift: true })).toEqual(single(0, 1));
    expect(move(single(0, 1), 'Enter', o)).toEqual(single(1, 1));
    expect(move(single(0, 1), 'Enter', { ...o, shift: true })).toEqual(single(0, 1));
  });

  it('selects rows and columns and keeps a selection inside a smaller grid', () => {
    expect(rangeOf(selectRow(2, 4))).toEqual({ top: 2, bottom: 2, left: 0, right: 3 });
    expect(rangeOf(selectColumn(1, 6))).toEqual({ top: 0, bottom: 5, left: 1, right: 1 });
    expect(contains(selectRow(2, 4), 2, 3)).toBe(true);
    expect(contains(selectRow(2, 4), 1, 0)).toBe(false);
    expect(clampSelection(single(9, 9), 3, 2)).toEqual(single(2, 1));
  });
});

describe('clipboard', () => {
  it('copies a range as TSV with the shown text and quotes tabs and newlines', () => {
    const data = [mkRow(0, { f_name: 'a\tb', f_qty: 5, f_stat: 'o2' }), mkRow(1, { f_name: 'line\nbreak' })];
    const tsv = toTsv(data, fields, { top: 0, bottom: 1, left: 0, right: 2 });
    expect(tsv).toBe('"a\tb"\t5\tDone\n"line\nbreak"\t\t');
    expect(parseTsv(tsv)).toEqual([['a\tb', '5', 'Done'], ['line\nbreak', '', '']]);
  });

  it('pastes a 200 x 10 block with coercion into the fields it covers', () => {
    const many = rows(250);
    const block = Array.from({ length: 200 }, (_, r) => `n${r}\t${r}\tto do`).join('\n');
    const result = pasteTsv(block, many, fields, { row: 10, col: 0 });
    expect(result.written).toBe(600);
    expect(result.skipped).toBe(0);
    expect(result.newRows).toHaveLength(0);
    expect(result.changes[many[10]?.id ?? '']).toEqual({ f_name: 'n0', f_qty: 0, f_stat: 'o1' });
    expect(result.changes[many[209]?.id ?? '']).toEqual({ f_name: 'n199', f_qty: 199, f_stat: 'o1' });
  });

  it('skips text that does not fit and asks for rows below the end', () => {
    const result = pasteTsv('x\tmany\tnope\ny\t2\tdone\nz\t3\tdone', rows(2), fields, { row: 0, col: 0 });
    expect(result.skipped).toBe(2);
    expect(result.newRows).toEqual([{ f_name: 'z', f_qty: 3, f_stat: 'o2' }]);
    expect(result.changes[rows(2)[1]?.id ?? '']).toEqual({ f_name: 'y', f_qty: 2, f_stat: 'o2' });
  });

  it('passes over computed cells without reporting them, and counts joined lines', () => {
    const result = pasteTsv('"two\nlines"\t1\tdone\t99', rows(1), fields, { row: 0, col: 0 });
    expect(result.skipped).toBe(0);
    expect(result.written).toBe(3);
    expect(result.joinedLines).toBe(1);
    expect(result.changes[rows(1)[0]?.id ?? '']).toEqual({ f_name: 'two lines', f_qty: 1, f_stat: 'o2' });
  });

  it('lists the option names a paste would have to create', () => {
    const missing = missingPasteOptions('a\t1\tBlocked\nb\t2\tblocked\nc\t3\tDone', fields, { row: 0, col: 0 });
    expect([...missing.entries()]).toEqual([['f_stat', ['Blocked']]]);
  });

  it('copies an HTML table for Excel with the cells escaped', () => {
    const data = [mkRow(0, { f_name: '<a> & b', f_qty: 5 })];
    expect(toHtml(data, fields, { top: 0, bottom: 0, left: 0, right: 1 })).toBe('<table><tr><td>&lt;a&gt; &amp; b</td><td>5</td></tr></table>');
  });

  it('pastes back what a copy wrote in de-DE', () => {
    const data = [mkRow(0, { f_qty: 1234.5 })];
    const tsv = toTsv(data, fields, { top: 0, bottom: 0, left: 1, right: 1 }, { locale: 'de-DE' });
    expect(tsv).toBe('1.234,5');
    expect(pasteTsv(tsv, data, fields, { row: 0, col: 1 }, undefined, { locale: 'de-DE' }).changes[data[0]?.id ?? '']).toEqual({ f_qty: 1234.5 });
  });

  it('fills a selected range with one pasted value', () => {
    const r = rows(4);
    const result = pasteTsv('7', r, fields, { row: 0, col: 1 }, { top: 0, bottom: 3, left: 1, right: 1 });
    expect(Object.values(result.changes).map((c) => c.f_qty)).toEqual([7, 7, 7, 7]);
  });

  it('clears a range but leaves computed fields', () => {
    const r = rows(2);
    const cleared = clearRange(r, fields, { top: 0, bottom: 1, left: 0, right: 3 });
    expect(cleared[r[0]?.id ?? '']).toEqual({ f_name: null, f_qty: null, f_stat: null });
  });

  it('fills down, continuing a number series from the first two rows', () => {
    const r = [mkRow(0, { f_name: 'a', f_qty: 1 }), mkRow(1, { f_qty: 2 }), mkRow(2), mkRow(3)];
    const filled = fillDown(r, fields, { top: 0, bottom: 3, left: 0, right: 1 });
    // The second row is part of the seed: it keeps its 2 and is not rewritten.
    expect(r.slice(1).map((row) => filled[row.id]?.f_qty ?? row.data.f_qty)).toEqual([2, 3, 4]);
    expect(r.slice(1).map((row) => filled[row.id]?.f_name)).toEqual(['a', 'a', 'a']);
  });

  it('drags a fill over new cells, continuing number and date series and repeating text', () => {
    const dated = { ...fields[0], id: 'f_day', name: 'Day', type: 'date' as const, config: {} };
    const cols = [fields[0] as FieldDef, fields[1] as FieldDef, dated];
    const r = [mkRow(0, { f_name: 'a', f_qty: 10, f_day: '2026-03-01' }), mkRow(1, { f_name: 'b', f_qty: 20, f_day: '2026-03-08' }), mkRow(2), mkRow(3), mkRow(4)];
    const filled = fillCells(r, cols, { top: 0, bottom: 1, left: 0, right: 2 }, { top: 0, bottom: 4, left: 0, right: 2 });
    expect(r.slice(2).map((row) => filled[row.id]?.f_qty)).toEqual([30, 40, 50]);
    expect(r.slice(2).map((row) => filled[row.id]?.f_day)).toEqual(['2026-03-15', '2026-03-22', '2026-03-29']);
    expect(r.slice(2).map((row) => filled[row.id]?.f_name)).toEqual(['a', 'b', 'a']);
  });

  it('fills right from the first column, carrying values through text into other types', () => {
    const r = [mkRow(0, { f_name: '12', f_qty: 1 })];
    const filled = fillRight(r, fields, { top: 0, bottom: 0, left: 0, right: 2 });
    expect(filled[r[0]?.id ?? '']).toEqual({ f_qty: 12 });
  });
});

describe('layout', () => {
  const data = [mkRow(0, { f_stat: 'o2' }), mkRow(1, { f_stat: 'o1' }), mkRow(2, { f_stat: 'o1' }), mkRow(3, {})];

  it('lists rows plainly with no groups', () => {
    expect(buildLayout(data, doc, [], new Set()).every((l) => l.kind === 'row')).toBe(true);
  });

  it('groups by option order with counts, empty first, and honors collapsed groups', () => {
    const lines = buildLayout(data, doc, [{ field: 'f_stat', dir: 'asc' }], new Set());
    const heads = lines.filter((l) => l.kind === 'group').map((l) => (l.kind === 'group' ? `${l.label}:${l.count}` : ''));
    expect(heads).toEqual(['Empty:1', 'To do:2', 'Done:1']);
    const collapsed = buildLayout(data, doc, [{ field: 'f_stat', dir: 'asc' }], new Set(['/o1']));
    expect(collapsed.filter((l) => l.kind === 'row')).toHaveLength(2);
  });

  it('numbers rows continuously across groups', () => {
    const lines = buildLayout(data, doc, [{ field: 'f_stat', dir: 'desc' }], new Set());
    expect(lines.flatMap((l) => (l.kind === 'row' ? [l.index] : []))).toEqual([0, 1, 2, 3]);
  });
});

describe('UndoStack', () => {
  it('undoes and redoes steps, and a new step ends the redo history', () => {
    const stack = new UndoStack();
    stack.push(cellEdit('one', { r: { f: 1 } }, { r: { f: 2 } }));
    stack.push(cellEdit('two', { r: { f: 2 } }, { r: { f: 3 } }));
    expect(stack.undo()?.label).toBe('two');
    expect(stack.canRedo).toBe(true);
    expect(stack.redo()?.redo.set).toEqual({ r: { f: 3 } });
    stack.undo();
    stack.push(cellEdit('three', {}, {}));
    expect(stack.canRedo).toBe(false);
    expect(stack.undo()?.label).toBe('three');
    expect(stack.undo()?.label).toBe('one');
    expect(stack.undo()).toBeUndefined();
  });
});

describe('defaultColumnWidth', () => {
  const field = (type: FieldDef['type']): FieldDef => ({ id: 'f', name: 'F', type, config: {} } as FieldDef);

  it('gives the first column the most room and the others what their type needs', () => {
    expect(defaultColumnWidth(field('text'), true)).toBeGreaterThan(defaultColumnWidth(field('text'), false));
    expect(defaultColumnWidth(field('date'), false)).toBeLessThan(defaultColumnWidth(field('text'), false));
    expect(defaultColumnWidth(field('checkbox'), false)).toBeLessThan(defaultColumnWidth(field('select'), false));
  });

  it('fits a title, a date, a select and a number in a stage with the side panel open', () => {
    const total = defaultColumnWidth(field('text'), true) + defaultColumnWidth(field('date'), false) + defaultColumnWidth(field('select'), false) + defaultColumnWidth(field('number'), false);
    expect(48 + total + 104).toBeLessThanOrEqual(740);
  });
});

describe('group lines', () => {
  it('carry the rows of the group, for the sums on its header', () => {
    const data = [mkRow(1, { f_stat: 'o1', f_qty: 2 }), mkRow(2, { f_stat: 'o1', f_qty: 3 }), mkRow(3, { f_stat: 'o2', f_qty: 4 })];
    const groups = buildLayout(data, doc, [{ field: 'f_stat', dir: 'asc' }], new Set()).flatMap((l) => (l.kind === 'group' ? [l] : []));
    expect(groups.map((g) => g.rows.length)).toEqual([2, 1]);
  });
});
