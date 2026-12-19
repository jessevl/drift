/**
 * @file formulaAssist.test.ts
 * @description The formula editor's helpers: completion by context, signature help, bracket matching, error spans and the result type of a typed expression.
 */
import { describe, expect, it } from 'vitest';
import { readBaseDoc, type FieldDef } from '@/items/bases/types';
import { argIndex, callAt, matchingBracket, resultTypeOfText, suggestionsAt, syntaxErrorOf } from './formulaAssist';

const doc = readBaseDoc(
  JSON.stringify({
    fields: {
      f_p: { id: 'f_p', name: 'Price', type: 'number' },
      f_d: { id: 'f_d', name: 'Due', type: 'date' },
      f_n: { id: 'f_n', name: 'Name', type: 'text' },
    },
    fieldOrder: ['f_p', 'f_d', 'f_n'],
  }),
);
const fields = Object.values(doc.fields) as FieldDef[];
const detail = (f: FieldDef) => f.type;

describe('completion', () => {
  it('offers fields inside an open brace', () => {
    expect(suggestionsAt('1 + {Pr', 7, fields, detail).map((s) => s.insert)).toEqual(['{Price}']);
  });
  it('offers functions (with their docs) and fields for a word', () => {
    const got = suggestionsAt('roundU', 6, fields, detail);
    expect(got[0]?.insert).toBe('roundUp(');
    expect(got[0]?.detail).toMatch(/away from zero/);
    expect(suggestionsAt('Pri', 3, fields, detail).map((s) => s.insert)).toContain('{Price}');
  });
  it('offers nothing inside a text, even an unclosed one', () => {
    expect(suggestionsAt('"rou', 4, fields, detail)).toEqual([]);
    expect(suggestionsAt('upper("ro") & ro', 9, fields, detail)).toEqual([]);
  });
  it('offers only functions after a dot', () => {
    expect(suggestionsAt('{Name}.upp', 10, fields, detail).map((s) => s.insert)).toEqual(['upper(']);
  });
});

describe('signature help', () => {
  it('names the function and the argument the caret is in', () => {
    const at = callAt('round({Price}, ', 15);
    expect(at?.spec.name).toBe('round');
    expect(at?.arg).toBe(1);
    expect(callAt('if(a, upper(', 12)?.spec.name).toBe('upper');
    expect(callAt('upper("x") + ', 13)).toBeNull();
  });
  it('counts the value before a method call as the first argument', () => {
    expect(callAt('{Name}.left(', 12)?.arg).toBe(1);
  });
  it('maps extra arguments onto a repeated last argument', () => {
    const at = callAt('sum(1, 2, 3, ', 13);
    expect(at && argIndex(at.spec, at.arg)).toBe(0);
  });
});

describe('brackets, errors and types', () => {
  it('finds the partner of the bracket at the caret', () => {
    expect(matchingBracket('max(1, (2))', 3)).toEqual([3, 10]);
    expect(matchingBracket('max(1, (2))', 11)).toEqual([10, 3]);
    expect(matchingBracket('max(1', 3)).toBeNull();
  });
  it('reports where a formula fails', () => {
    expect(syntaxErrorOf('1 + ')).toMatchObject({ start: 4 });
    expect(syntaxErrorOf('"abc')).toMatchObject({ start: 0, end: 4 });
    expect(syntaxErrorOf('1 + 2')).toBeNull();
  });
  it('infers what the formula returns', () => {
    expect(resultTypeOfText(doc, '{Price} * 2')).toBe('number');
    expect(resultTypeOfText(doc, 'Due + 1')).toBe('date');
    expect(resultTypeOfText(doc, '{Name} & "!"')).toBe('text');
    expect(resultTypeOfText(doc, '1 +')).toBeNull();
  });
});
