/**
 * @file formulaShift.test.ts
 * @description Moving formulas the way Excel's fill and sort do: relative parts shift, anchored parts stay, names and strings are untouched.
 */
import { describe, expect, it } from 'vitest';
import { shiftFormula } from './formulaShift';

describe('shiftFormula', () => {
  it('shifts relative cell references and keeps anchored parts', () => {
    expect(shiftFormula('A1+B2', 1, 0)).toBe('A2+B3');
    expect(shiftFormula('$A1+A$1+$A$1', 2, 3)).toBe('$A3+D$1+$A$1');
    expect(shiftFormula('SUM(B2:B3)', 1, 0)).toBe('SUM(B3:B4)');
    expect(shiftFormula('Z1', 0, 1)).toBe('AA1');
    expect(shiftFormula('a1*2', 1, 0)).toBe('A2*2');
  });

  it('shifts references on other sheets, quoted or not', () => {
    expect(shiftFormula('Sheet2!A1', 1, 0)).toBe('Sheet2!A2');
    expect(shiftFormula("'My Sheet'!B2+'It''s'!C3", 1, 1)).toBe("'My Sheet'!C3+'It''s'!D4");
  });

  it('shifts whole-column and whole-row ranges along their own axis only', () => {
    expect(shiftFormula('SUM(A:A)', 5, 1)).toBe('SUM(B:B)');
    expect(shiftFormula('SUM($A:B)', 0, 1)).toBe('SUM($A:C)');
    expect(shiftFormula('SUM(1:2)', 3, 0)).toBe('SUM(4:5)');
  });

  it('leaves strings, function names, defined names, numbers and structured references alone', () => {
    expect(shiftFormula('"A1"&B1', 1, 0)).toBe('"A1"&B2');
    expect(shiftFormula('LOG10(A1)', 1, 0)).toBe('LOG10(A2)');
    expect(shiftFormula('Rate2023*A1+Tax_1', 1, 0)).toBe('Rate2023*A2+Tax_1');
    expect(shiftFormula('1E5+A1+0.5', 1, 0)).toBe('1E5+A2+0.5');
    expect(shiftFormula('SUM(Table1[Amount])+C1', 1, 0)).toBe('SUM(Table1[Amount])+C2');
    expect(shiftFormula('TRUE', 4, 4)).toBe('TRUE');
  });

  it('writes #REF! for a reference pushed off the sheet', () => {
    expect(shiftFormula('A1+B2', -1, 0)).toBe('#REF!+B1');
    expect(shiftFormula('A1', 0, -1)).toBe('#REF!');
  });

  it('returns the formula unchanged for a zero move', () => {
    expect(shiftFormula('A1', 0, 0)).toBe('A1');
  });
});
