/**
 * @file baseRecord.test.ts
 * @description The open field's id for the grid header: an existing field, never the new-field form.
 */
import { describe, expect, it } from 'vitest';
import { selectOpenFieldId } from './baseRecord';
describe('selectOpenFieldId', () => {
  it('names an existing field, not the new-field form', () => {
    expect(selectOpenFieldId({ field: { kind: 'field', id: 'f1' } })).toBe('f1');
    expect(selectOpenFieldId({ field: { kind: 'new' } })).toBeNull();
    expect(selectOpenFieldId({ field: null })).toBeNull();
  });
});
