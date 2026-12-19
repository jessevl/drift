/**
 * @file related.test.ts
 * @description The shared rollup cases (shared/formula-vectors.json, "rollups") and cell conversion cases (shared/formula-cell-vectors.json) that the server's rollup and cell conversion also pass, plus a lookup, a conditional rollup and dot access computed on the device, and bare field names stored as ids.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cellToValue, evaluateFormulaField, expressionToIds, expressionToNames, type RelatedContext } from './cells';
import { evaluateRelatedField, rollup } from './related';
import { date, errCode, fromJson, isErr, toJson, type V } from './value';
import type { BaseDoc, BaseRow, FieldDef } from '../types';
import { readBaseDoc } from '../types';

const shared = (name: string): unknown => JSON.parse(readFileSync(path.resolve(import.meta.dirname, `../../../../../shared/${name}`), 'utf8'));

function vectorValue(raw: unknown): V {
  if (typeof raw === 'object' && raw !== null && '$date' in raw) {
    const d = (raw as { $date: string | { start: string; end?: string } }).$date;
    return typeof d === 'string' ? date(d) : date(d.start, d.end);
  }
  return fromJson(raw);
}

function describeV(v: V): unknown {
  switch (v.k) {
    case 'date':
      return v.end ? { $date: { start: v.s, end: v.end } } : { $date: v.s };
    case 'row':
      return { $row: [v.base, v.s] };
    case 'list':
      return v.l.map(describeV);
  }
  return toJson(v);
}

describe('rollup vectors', () => {
  const { rollups } = shared('formula-vectors.json') as { rollups: { agg: string; values: unknown[]; rows: number; expect?: unknown; error?: string }[] };
  for (const c of rollups) {
    it(`${c.agg} of ${JSON.stringify(c.values)}`, () => {
      const got = rollup(c.agg, c.values.map(vectorValue), c.rows);
      if (c.error) expect(errCode(got)).toBe(c.error);
      else expect(toJson(got)).toEqual(c.expect ?? null);
    });
  }
});

describe('cell conversion vectors', () => {
  const v = shared('formula-cell-vectors.json') as { row: Partial<BaseRow>; cases: { field: Partial<FieldDef> & { id: string; type: FieldDef['type'] }; expect: unknown }[] };
  const row = { ...v.row, order: '', parentRow: '', workspace: 'w', hlc: {}, deleted: '' } as BaseRow;
  for (const c of v.cases) {
    it(`${c.field.id} (${c.field.type})`, () => {
      const field: FieldDef = { name: c.field.id, config: {}, ...c.field };
      expect(describeV(cellToValue(field, row))).toEqual(c.expect);
    });
  }
});

describe('related rows on the device', () => {
  const orders = readBaseDoc(
    JSON.stringify({
      fields: {
        o_name: { id: 'o_name', name: 'Name', type: 'text' },
        o_amount: { id: 'o_amount', name: 'Amount', type: 'number' },
      },
      fieldOrder: ['o_name', 'o_amount'],
    }),
  );
  const customers: BaseDoc = readBaseDoc(
    JSON.stringify({
      fields: {
        c_name: { id: 'c_name', name: 'Name', type: 'text' },
        c_orders: { id: 'c_orders', name: 'Orders', type: 'relation', config: { target: 'b_orders' } },
        c_names: { id: 'c_names', name: 'Order names', type: 'lookup', config: { relation: 'c_orders', field: 'o_name' } },
        c_big: { id: 'c_big', name: 'Big', type: 'rollup', config: { relation: 'c_orders', field: 'o_amount', agg: 'sum', where: '{Amount} >= 100' } },
        c_dot: { id: 'c_dot', name: 'Dot', type: 'formula', config: { expression: '{Orders}.filter(o => o.Amount < 100).sum(o => o.Amount)' } },
      },
      fieldOrder: ['c_name', 'c_orders', 'c_names', 'c_big', 'c_dot'],
    }),
  );
  const mk = (id: string, base: string, data: Record<string, unknown>): BaseRow => ({ id, base, workspace: 'w', order: '', parentRow: '', data, calc: {}, hlc: {}, seq: 0, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '' });
  const orderRows = new Map([
    ['o1', mk('o1', 'b_orders', { o_name: 'Pens', o_amount: 100 })],
    ['o2', mk('o2', 'b_orders', { o_name: 'Ink', o_amount: 50 })],
  ]);
  const ctx: RelatedContext = { docOf: (id) => (id === 'b_orders' ? orders : undefined), rowsOf: (id) => (id === 'b_orders' ? orderRows : undefined) };
  const acme = mk('c1', 'b_customers', { c_name: 'Acme', c_orders: ['o1', 'o2'] });
  const field = (id: string): FieldDef => customers.fields[id] as FieldDef;

  it('computes lookups, conditional rollups and dot access from the rows here', () => {
    expect(toJson(evaluateRelatedField(customers, field('c_names'), acme, ctx) ?? { k: 'null' })).toEqual(['Pens', 'Ink']);
    expect(toJson(evaluateRelatedField(customers, field('c_big'), acme, ctx) ?? { k: 'null' })).toBe(100);
    expect(toJson(evaluateFormulaField(customers, field('c_dot'), acme, Date.now(), ctx))).toBe(50);
  });

  it('leaves a lookup to the server when the related rows are not here', () => {
    expect(evaluateRelatedField(customers, field('c_names'), acme, { docOf: () => undefined, rowsOf: () => undefined })).toBeUndefined();
    expect(isErr(evaluateFormulaField(customers, field('c_dot'), acme, Date.now()))).toBe(true);
  });

  it('stores bare field names as ids and shows them as names', () => {
    const stored = expressionToIds(orders, 'Amount * 2 + map(split(Name, ","), Amount => len(Amount)) & "{Amount}"');
    expect(stored).toBe('{o_amount} * 2 + map(split({o_name}, ","), Amount => len(Amount)) & "{Amount}"');
    expect(expressionToNames(orders, stored)).toBe('{Amount} * 2 + map(split({Name}, ","), Amount => len(Amount)) & "{Amount}"');
  });

  it('leaves a reference still being typed open, so the stored form stays as broken as the text', () => {
    expect(expressionToIds(orders, '{Amount} + {Name')).toBe('{o_amount} + {Name');
    expect(expressionToNames(orders, '{o_amount} + {o_name')).toBe('{Amount} + {o_name');
  });
});
