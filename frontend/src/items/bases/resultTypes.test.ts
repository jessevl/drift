/**
 * @file resultTypes.test.ts
 * @description Result types of computed fields on the client (stored or inferred), volatility, the document with result types written in, and the filter operators they select.
 */
import { describe, expect, it } from 'vitest';
import { operatorsFor } from './filterOps';
import { isVolatile, resultTypeOf, withResultTypes } from './resultTypes';
import { readBaseDoc, type FieldDef } from './types';

const doc = readBaseDoc(
  JSON.stringify({
    fields: {
      f_q: { id: 'f_q', name: 'Qty', type: 'number' },
      f_due: { id: 'f_due', name: 'Due', type: 'date' },
      f_rel: { id: 'f_rel', name: 'Orders', type: 'relation', config: {} },
      f_tot: { id: 'f_tot', name: 'Total', type: 'formula', config: { expression: '{f_q} * 2' } },
      f_soon: { id: 'f_soon', name: 'Soon', type: 'formula', config: { expression: 'dateAdd(today(), 1, "day")' } },
      f_late: { id: 'f_late', name: 'Late', type: 'formula', config: { expression: '{Soon} < {Due}' } },
      f_look: { id: 'f_look', name: 'Quantities', type: 'lookup', config: { relation: 'f_rel', field: 'f_q' } },
      f_first: { id: 'f_first', name: 'First', type: 'rollup', config: { relation: 'f_rel', field: 'f_due', agg: 'earliest' } },
      f_stale: { id: 'f_stale', name: 'Stale', type: 'formula', config: { expression: '1', resultType: 'date' } },
    },
  }),
);
const f = (id: string) => doc.fields[id] as FieldDef;

describe('result types', () => {
  it('infers what a computed field holds, and prefers what the server stored', () => {
    expect(resultTypeOf(doc, f('f_tot'))).toBe('number');
    expect(resultTypeOf(doc, f('f_soon'))).toBe('date');
    expect(resultTypeOf(doc, f('f_late'))).toBe('boolean');
    expect(resultTypeOf(doc, f('f_look'))).toBe('list');
    expect(resultTypeOf(doc, f('f_first'))).toBe('date');
    expect(resultTypeOf(doc, f('f_stale'))).toBe('date');
    expect(resultTypeOf(doc, f('f_q'))).toBeUndefined();
  });

  it('marks formulas that read the clock, directly or through another formula', () => {
    expect(isVolatile(doc, f('f_soon'))).toBe(true);
    expect(isVolatile(doc, f('f_late'))).toBe(true);
    expect(isVolatile(doc, f('f_tot'))).toBe(false);
  });

  it('writes current result types into the document', () => {
    const next = withResultTypes(doc);
    expect(next.fields.f_stale?.config.resultType).toBe('number');
    expect(next.fields.f_soon?.config).toMatchObject({ resultType: 'date', volatile: true });
    expect(withResultTypes(next)).toBe(next);
  });

  it('offers the operators of the result type', () => {
    expect(operatorsFor(f('f_tot'), doc).map((o) => o.op)).toContain('between');
    expect(operatorsFor(f('f_soon'), doc).map((o) => o.op)).toContain('thisWeek');
    expect(operatorsFor(f('f_late'), doc).map((o) => o.op)).toEqual(['checked', 'unchecked']);
    expect(operatorsFor(f('f_look'), doc).map((o) => o.op)).toEqual(['contains', 'notContains', 'isEmpty', 'isNotEmpty']);
  });
});
