/**
 * @file timeline.test.ts
 * @description Tests of the timeline model (bars, summaries, span, ticks, what a drag writes), the parent-child tree, formula cell conversion and renames, the circle check, and computed cell text.
 */
import { describe, expect, it } from 'vitest';
import { buildTree, hasSubRows } from '../grid/treeModel';
import { cellText } from '@/items/bases/format';
import { evaluateFormulaField, expressionProblem, expressionToIds, expressionToNames, findCycle } from '@/items/bases/formula/cells';
import { toJson } from '@/items/bases/formula/value';
import { readBaseDoc, type BaseRow, type FieldDef } from '@/items/bases/types';
import { barOf, dragWrites, spanOf, summaryOf, ticksOf } from './timelineModel';

const start: FieldDef = { id: 'f_s', name: 'Start', type: 'date', config: {} };
const end: FieldDef = { id: 'f_e', name: 'End', type: 'date', config: {} };

const row = (id: string, data: Record<string, unknown>, parentRow = '', calc: Record<string, unknown> = {}): BaseRow => ({
  id, base: 'b', workspace: 'w', order: id, parentRow, data, calc, hlc: {}, seq: 1, created: '2026-01-01T00:00:00.000Z', updated: '2026-01-01T00:00:00.000Z', createdBy: '', updatedBy: '', deleted: '',
});

describe('timeline model', () => {
  it('reads a bar from the start and end fields, never ending before it starts', () => {
    expect(barOf(row('a', { f_s: '2026-10-01', f_e: '2026-10-05' }), start, end)).toEqual({ start: '2026-10-01', end: '2026-10-05' });
    expect(barOf(row('a', { f_s: '2026-10-05', f_e: '2026-10-01' }), start, end)).toEqual({ start: '2026-10-05', end: '2026-10-05' });
    expect(barOf(row('a', { f_s: { start: '2026-10-01', end: '2026-10-03' } }), start, undefined)).toEqual({ start: '2026-10-01', end: '2026-10-03' });
    expect(barOf(row('a', {}), start, end)).toBeNull();
  });

  it('summarizes children and picks a span around the bars and today', () => {
    expect(summaryOf([{ start: '2026-10-03', end: '2026-10-04' }, null, { start: '2026-10-01', end: '2026-10-02' }])).toEqual({ start: '2026-10-01', end: '2026-10-04' });
    expect(summaryOf([null])).toBeNull();
    const span = spanOf([{ start: '2026-10-10', end: '2026-10-12' }], '2026-10-19', 'day');
    expect(span.start < '2026-10-10' && span.end > '2026-10-19').toBe(true);
    expect(spanOf([], '2026-10-19', 'week').start < '2026-10-19').toBe(true);
  });

  it('makes ticks for each zoom', () => {
    const span = { start: '2026-10-01', end: '2026-12-31' };
    expect(ticksOf(span, 'day')).toHaveLength(92);
    expect(ticksOf(span, 'month').map((t) => t.day)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
    expect(ticksOf(span, 'quarter')[0]?.label).toBe('Q4 2026');
    expect(ticksOf(span, 'week').every((t) => new Date(`${t.day}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
  });

  it('writes both dates for a move and one for an edge, with separate fields', () => {
    const r = row('a', { f_s: '2026-10-01', f_e: '2026-10-05' });
    expect(dragWrites(r, start, end, 'move', 2).map((w) => [w.field.id, w.value])).toEqual([['f_s', '2026-10-03'], ['f_e', '2026-10-07']]);
    expect(dragWrites(r, start, end, 'end', 3).map((w) => [w.field.id, w.value])).toEqual([['f_e', '2026-10-08']]);
    expect(dragWrites(r, start, end, 'start', -1).map((w) => [w.field.id, w.value])).toEqual([['f_s', '2026-09-30']]);
    expect(dragWrites(r, start, end, 'end', -9)).toEqual([]); // the end cannot pass the start
    expect(dragWrites(r, start, end, 'move', 0)).toEqual([]);
  });

  it('stretches a single date field into a range', () => {
    const r = row('a', { f_s: '2026-10-01' });
    expect(dragWrites(r, start, undefined, 'end', 2)[0]?.value).toEqual({ start: '2026-10-01', end: '2026-10-03' });
    expect(dragWrites(r, start, undefined, 'move', 2)[0]?.value).toBe('2026-10-03');
  });
});

describe('parent-child rows', () => {
  const rows = [row('a', {}), row('b', {}, 'a'), row('c', {}), row('d', {}, 'b'), row('e', {}, 'missing')];

  it('puts children under their parent with depths, and treats a missing parent as top level', () => {
    expect(hasSubRows(rows)).toBe(true);
    const t = buildTree(rows, new Set());
    expect(t.rows.map((r) => r.id)).toEqual(['a', 'b', 'd', 'c', 'e']);
    expect(t.info.get('d')?.depth).toBe(2);
    expect(t.info.get('a')?.hasChildren).toBe(true);
  });

  it('hides the descendants of a collapsed row and survives a cycle of parents', () => {
    expect(buildTree(rows, new Set(['a'])).rows.map((r) => r.id)).toEqual(['a', 'c', 'e']);
    const loop = [row('x', {}, 'y'), row('y', {}, 'x')];
    expect(buildTree(loop, new Set()).rows).toHaveLength(2);
    expect(hasSubRows([row('a', {}), row('b', {})])).toBe(false);
  });
});

describe('formula cells', () => {
  const doc = readBaseDoc(
    JSON.stringify({
      primaryField: 'f_n',
      fieldOrder: ['f_n', 'f_q', 'f_t', 'f_a', 'f_b'],
      fields: {
        f_n: { id: 'f_n', name: 'Name', type: 'text' },
        f_q: { id: 'f_q', name: 'Quantity', type: 'number' },
        f_t: { id: 'f_t', name: 'Total', type: 'formula', config: { expression: '{f_q} * 2' } },
        f_a: { id: 'f_a', name: 'A', type: 'formula', config: { expression: '{B} + 1' } },
        f_b: { id: 'f_b', name: 'B', type: 'formula', config: { expression: '{f_q}' } },
      },
    }),
  );

  it('evaluates a formula field on a row, with references by id or by name', () => {
    const r = row('r', { f_q: 4 });
    expect(toJson(evaluateFormulaField(doc, doc.fields.f_t as FieldDef, r))).toBe(8);
    expect(toJson(evaluateFormulaField(doc, { ...(doc.fields.f_t as FieldDef), config: { expression: '{Quantity} + 1' } }, r))).toBe(5);
    expect(toJson(evaluateFormulaField(doc, { ...(doc.fields.f_t as FieldDef), config: { expression: '{Nope}' } }, r))).toMatchObject({ $error: expect.stringContaining('#NAME') });
  });

  it('shows names and stores ids so a rename never breaks a formula', () => {
    expect(expressionToNames(doc, '{f_q} * 2')).toBe('{Quantity} * 2');
    expect(expressionToIds(doc, '{Quantity} * {Unknown}')).toBe('{f_q} * {Unknown}');
  });

  it('finds circles among computed fields and explains why an expression cannot be saved', () => {
    expect(findCycle(doc, 'b')).toBe('');
    const looped = { ...doc, fields: { ...doc.fields, f_b: { ...(doc.fields.f_b as FieldDef), config: { expression: '{A}' } } } };
    expect(findCycle(looped, 'b')).toMatch(/A -> B -> A|B -> A -> B/);
    expect(expressionProblem(doc, 'b', null, '')).toMatch(/empty/);
    expect(expressionProblem(doc, 'b', null, '{f_q} +')).toBeTruthy();
    expect(expressionProblem(doc, 'b', null, '{Missing}')).toMatch(/Unknown field/);
    expect(expressionProblem(doc, 'b', doc.fields.f_b as FieldDef, '{A}')).toMatch(/circle/);
    expect(expressionProblem(doc, 'b', null, '{Quantity} * 3')).toBe('');
  });

  it('writes computed cells as text: numbers, lists, error messages, booleans and dates', () => {
    const f = doc.fields.f_t as FieldDef;
    expect(cellText(f, 8)).toBe('8');
    expect(cellText(f, ['a', 'b'])).toBe('a, b');
    expect(cellText(f, { $error: '#DIV/0' })).toBe('#DIV/0');
    expect(cellText(f, { $error: '#VALUE: x is not a number' })).toBe('#VALUE: x is not a number');
    expect(cellText(f, true)).toBe('true');
    expect(cellText(f, false)).toBe('false');
    expect(cellText({ ...f, config: { resultType: 'date', time: false } }, '2026-03-01T10:00')).not.toContain('10');
    expect(cellText({ ...f, type: 'rollup' }, 12.5)).toBe('12.5');
  });
});
