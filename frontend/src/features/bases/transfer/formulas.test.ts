/**
 * @file formulas.test.ts
 * @description Tests of the Excel formula reader and its translation into Drift formulas: same-row columns, functions, ranges of one row, lookups into other sheets, and the cases that import as values.
 */
import { describe, expect, it, vi } from 'vitest';
import { parseExcel, relativeForm } from './excelFormula';
import { analyzeFormulas, type FormulaColumn } from './formulas';

// A fixed list, so the test does not change when the formula language gains functions (the translator reads the list at run time).
vi.mock('@/generated/formulaFunctions', () => ({ FUNCTION_NAMES: ['if', 'sum', 'left', 'upper', 'dateDiff', 'ifError'] }));

/** A column of formulas in rows 2.. of a sheet whose table starts at A1 (grid row 1 is sheet row 2). */
function column(col: number, formulas: string[], width = 6): FormulaColumn | undefined {
  const byRow: Record<number, string> = {};
  formulas.forEach((f, i) => (byRow[i + 1] = f));
  return analyzeFormulas({ formulas: byRow, filled: formulas.length, col, firstRow: 0, firstCol: 0, width });
}

describe('excel formulas', () => {
  it('reads precedence, strings, references and ranges', () => {
    expect(parseExcel('=1+2*3^2')).toEqual({ t: 'bin', op: '+', l: { t: 'num', v: 1 }, r: { t: 'bin', op: '*', l: { t: 'num', v: 2 }, r: { t: 'bin', op: '^', l: { t: 'num', v: 3 }, r: { t: 'num', v: 2 } } } });
    expect(parseExcel('"a""b"&A1')).toMatchObject({ op: '&', l: { t: 'str', v: 'a"b' }, r: { t: 'ref', ref: { col: 0, row: 0 } } });
    expect(parseExcel("SUM('My sheet'!$B$2:C9)")).toMatchObject({ t: 'call', name: 'SUM', args: [{ t: 'range', from: { sheet: 'My sheet', col: 1, row: 1, colAbs: true, rowAbs: true }, to: { col: 2, row: 8 } }] });
    expect(parseExcel('_xlfn.IFS(A1>1,"x",TRUE,"y")')).toMatchObject({ name: 'IFS' });
    expect(parseExcel('LOG10(A1)')).toMatchObject({ t: 'call', name: 'LOG10' });
  });
  it('compares copies of a formula down a column in relative form', () => {
    expect(relativeForm('=B2*C2', 1, 3)).toBe(relativeForm('=B3*C3', 2, 3));
    expect(relativeForm('=B2*C2', 1, 3)).not.toBe(relativeForm('=B2*C3', 2, 3));
    expect(relativeForm('=B2*$F$1', 1, 3)).toBe(relativeForm('=B3*$F$1', 2, 3));
  });
});

describe('translation', () => {
  it('turns a same-row formula into a Drift formula with column references', () => {
    expect(column(3, ['=B2*C2', '=B3*C3'])).toEqual({ kind: 'formula', formula: '({#1} * {#2})' });
    expect(column(3, ['=IF(B2>=10,"big","small")', '=IF(B3>=10,"big","small")'])).toEqual({ kind: 'formula', formula: 'if(({#1} >= 10), "big", "small")' });
    expect(column(4, ['=SUM(A2:C2)', '=SUM(A3:C3)'])).toEqual({ kind: 'formula', formula: 'sum({#0}, {#1}, {#2})' });
    expect(column(2, ['=LEFT(A2)&"-"&UPPER(B2)', '=LEFT(A3)&"-"&UPPER(B3)'])).toEqual({ kind: 'formula', formula: '((left({#0}, 1) & "-") & upper({#1}))' });
    expect(column(2, ['=DATEDIF(A2,B2,"D")', '=DATEDIF(A3,B3,"D")'])).toEqual({ kind: 'formula', formula: 'dateDiff({#1}, {#0}, "days")' });
    expect(column(2, ['=A2<>B2', '=A3<>B3'])).toEqual({ kind: 'formula', formula: '({#0} != {#1})' });
    expect(column(1, ['=A2*10%', '=A3*10%'])).toEqual({ kind: 'formula', formula: '({#0} * (10 / 100))' });
  });
  it('imports as values what reaches across rows, anchors, or is not the same on every row', () => {
    expect(column(1, ['=A2', '=A2+A3'])).toEqual({ kind: 'values', note: 'its formula differs from row to row' });
    expect(column(1, ['=A1+A2', '=A2+A3'])).toEqual({ kind: 'values', note: 'it reads other rows' });
    expect(column(1, ['=A2*$F$1', '=A3*$F$1'])).toEqual({ kind: 'values', note: 'it uses a fixed cell ($A$1)' });
    expect(column(1, ['=SUM(A$2:A2)', '=SUM(A$2:A3)'])).toMatchObject({ kind: 'values' });
    expect(column(1, ['=Other!A2', '=Other!A3'])).toEqual({ kind: 'values', note: 'it reads another sheet' });
    expect(column(1, ['=NPV(A2,A2)', '=NPV(A3,A3)'])).toEqual({ kind: 'values', note: "it uses NPV, which Drift formulas do not have" });
  });
  it('falls back to values for a function the formula language does not have yet, by its name list', () => {
    expect(column(1, ['=WORKDAY(A2,5)', '=WORKDAY(A3,5)'])).toMatchObject({ kind: 'values', note: expect.stringContaining('do not have yet') });
  });
  it('reads lookups into another sheet as links', () => {
    expect(column(2, ['=VLOOKUP(A2,Clients!A:C,3,FALSE)', '=VLOOKUP(A3,Clients!A:C,3,FALSE)'])).toEqual({ kind: 'lookup', keyCol: 0, sheet: 'Clients', matchCol: 0, valueCol: 2 });
    expect(column(2, ['=IFERROR(XLOOKUP(B2,Clients!$B$2:$B$9,Clients!$D$2:$D$9),"")', '=IFERROR(XLOOKUP(B3,Clients!$B$2:$B$9,Clients!$D$2:$D$9),"")'])).toEqual({ kind: 'lookup', keyCol: 1, sheet: 'Clients', matchCol: 1, valueCol: 3 });
    expect(column(2, ['=INDEX(Clients!C:C,MATCH(A2,Clients!A:A,0))', '=INDEX(Clients!C:C,MATCH(A3,Clients!A:A,0))'])).toEqual({ kind: 'lookup', keyCol: 0, sheet: 'Clients', matchCol: 0, valueCol: 2 });
  });
  it('has nothing to say about a column without formulas, and notes a partly computed one', () => {
    expect(analyzeFormulas({ formulas: {}, filled: 3, col: 0, firstRow: 0, firstCol: 0, width: 2 })).toBeUndefined();
    expect(analyzeFormulas({ formulas: { 1: '=A2' }, filled: 5, col: 1, firstRow: 0, firstCol: 0, width: 2 })).toEqual({ kind: 'values', note: 'only some of its rows hold a formula' });
  });
});
