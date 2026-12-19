/**
 * @file convertTypes.test.ts
 * @description Which conversions the field panel offers and how an unfinished conversion is read from the document.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { emptyBaseDoc } from '@/items/bases/types';
import { isConvertible, pendingConversion } from './convertTypes';

describe('isConvertible', () => {
  it('needs two different types that both have rules', () => {
    expect(isConvertible('text', 'number')).toBe(true);
    expect(isConvertible('text', 'text')).toBe(false);
    expect(isConvertible('text', 'relation')).toBe(false);
  });
});

describe('pendingConversion', () => {
  it('reads the target of a conversion the server has not finished', () => {
    const doc = { ...emptyBaseDoc(), converting: { f_qty: { to: 'text', since: 'x' } } };
    expect(pendingConversion(doc, 'f_qty')).toBe('text');
    expect(pendingConversion(doc, 'f_other')).toBeUndefined();
  });
  it('is undefined for a document without marks or with odd ones', () => {
    expect(pendingConversion(emptyBaseDoc(), 'f')).toBeUndefined();
    expect(pendingConversion({ ...emptyBaseDoc(), converting: 'x' }, 'f')).toBeUndefined();
    expect(pendingConversion({ ...emptyBaseDoc(), converting: { f: 3 } }, 'f')).toBeUndefined();
  });
});
