/**
 * @file plan.test.ts
 * @description Tests of the plan's column reading (decimal commas, day-first dates, percents), what an import adds to a document and how it merges into the live one (and comes out again on undo), the formula guard of our own export, and the wizard's row count.
 */
import { describe, expect, it } from 'vitest';
import { emptyBaseDoc } from '@/items/bases/types';
import { addField, addOption } from '../docOps';
import { buildPlan, mergeAdditions } from './convert';
import { detectColumn } from './detect';
import { additionsFrom, removeAdditions } from './runImport';
import { gridOfText, stripFormulaGuard } from './tabular';
import { rowsSentence } from './wizardModel';

describe('reading columns', () => {
  it('reads decimal commas and day-first dates by the column, and percents as a base stores them', () => {
    const table = { headers: ['Name', 'Amount', 'When', 'Share'], rows: [['A', '1.234,5', '03/04/2026', '12,5%'], ['B', '7,25', '31/01/2026 14:30', '3%']] };
    const amount = detectColumn(table.rows.map((r) => r[1] ?? null));
    expect(amount).toMatchObject({ type: 'number', read: { decimal: ',' } });
    expect(detectColumn(table.rows.map((r) => r[2] ?? null))).toMatchObject({ type: 'date', read: { monthFirst: false } });
    const doc = emptyBaseDoc();
    const plan = buildPlan(doc, table, [{ kind: 'field', fieldId: doc.primaryField }, { kind: 'new', name: 'Amount', type: 'number' }, { kind: 'new', name: 'When', type: 'date' }, { kind: 'new', name: 'Share', type: 'number' }], table.headers.map((_, col) => ({ read: detectColumn(table.rows.map((r) => r[col] ?? null)).read })));
    const [, a, w, s] = plan.ids;
    expect(plan.rows.map((r) => r[a as string])).toEqual([1234.5, 7.25]);
    expect(plan.rows.map((r) => r[w as string])).toEqual(['2026-04-03', '2026-01-31T14:30']);
    expect(plan.rows.map((r) => r[s as string])).toEqual([12.5, 3]);
    expect(plan.doc.fields[s as string]?.config).toMatchObject({ format: 'percent' });
    expect(plan.doc.fields[w as string]?.config).toEqual({ time: true });
  });
  it('does not take codes with leading zeros or phone numbers for numbers', () => {
    expect(detectColumn(['0123', '0456', '7890']).type).toBe('text');
    expect(detectColumn(['+31 6 1234 5678', '+44 20 7946 0958']).type).toBe('text');
    expect(detectColumn(['1 234', '5 678']).type).toBe('number');
  });
});

describe('document additions', () => {
  it('lists what a plan added and merges it into a document edited meanwhile', () => {
    const start = addField(emptyBaseDoc(), 'Status', 'select');
    const plan = buildPlan(start.doc, { headers: ['Name', 'Status', 'Qty'], rows: [['a', 'Open', '1']] }, [{ kind: 'field', fieldId: start.doc.primaryField }, { kind: 'field', fieldId: start.id }, { kind: 'new', name: 'Qty', type: 'number' }]);
    expect(plan.added.fields.map((f) => f.name)).toEqual(['Qty']);
    expect(plan.added.options[start.id]?.map((o) => o.name)).toEqual(['Open']);
    // Someone renamed a field and added an option while the import ran: both stay.
    const renamed = { ...start.doc, fields: { ...start.doc.fields, [start.doc.primaryField]: { ...(start.doc.fields[start.doc.primaryField] as NonNullable<(typeof start.doc.fields)[string]>), name: 'Title' } } };
    const live = addOption(renamed, start.id, 'Closed').doc;
    const merged = mergeAdditions(live, plan.added);
    expect(merged.fields[merged.primaryField]?.name).toBe('Title');
    expect(merged.fields[start.id]?.config.options?.map((o) => o.name)).toEqual(['Closed', 'Open']);
    expect(Object.values(merged.fields).map((f) => f.name)).toContain('Qty');
    expect(mergeAdditions(merged, plan.added)).toBe(merged);
    // Undo takes away exactly what the import added.
    const added = additionsFrom(JSON.parse(JSON.stringify(plan.added)));
    expect(added).not.toBeNull();
    const undone = removeAdditions(merged, added as NonNullable<typeof added>);
    expect(Object.values(undone.fields).find((f) => f.name === 'Qty')?.deleted).toBe(true);
    expect(undone.fields[start.id]?.config.options?.map((o) => o.name)).toEqual(['Closed']);
    expect(additionsFrom(null)).toBeNull();
    expect(additionsFrom({ fields: 'x' })).toBeNull();
  });
});

describe('formula guard', () => {
  it('takes off only the apostrophe our export adds', () => {
    expect(stripFormulaGuard("'=SUM(A1)")).toBe('=SUM(A1)');
    expect(stripFormulaGuard("'-abc")).toBe('-abc');
    expect(stripFormulaGuard("'-4")).toBe("'-4");
    expect(stripFormulaGuard("'hello")).toBe("'hello");
    expect(gridOfText("x\n'@me", ',')[1]).toEqual(['@me']);
  });
});

describe('row count', () => {
  it('counts the rows that add something', () => {
    expect(rowsSentence(1204, false, false)).toBe('1,204 rows will be added.');
    expect(rowsSentence(1, true, true)).toBe('1+ row will be added to a new base.');
  });
});
