/**
 * @file formulaNames.test.ts
 * @description The Excel translation against the real generated function list: the functions the formula language has (IFERROR, ROUNDUP, EOMONTH, EDATE, TEXT, WORKDAY, NETWORKDAYS...) translate to their Drift names.
 */
import { describe, expect, it } from 'vitest';
import { analyzeFormulas } from './formulas';

const column = (formulas: string[]) => {
  const byRow: Record<number, string> = {};
  formulas.forEach((f, i) => (byRow[i + 1] = f));
  return analyzeFormulas({ formulas: byRow, filled: formulas.length, col: 2, firstRow: 0, firstCol: 0, width: 4 });
};

describe('excel functions with the real formula language', () => {
  it.each([
    ['=IFERROR(A2/B2,0)', '=IFERROR(A3/B3,0)', 'ifError(({#0} / {#1}), 0)'],
    ['=ROUNDUP(A2,1)', '=ROUNDUP(A3,1)', 'roundUp({#0}, 1)'],
    ['=EOMONTH(A2,0)', '=EOMONTH(A3,0)', 'eomonth({#0}, 0)'],
    ['=EDATE(A2,B2)', '=EDATE(A3,B3)', 'edate({#0}, {#1})'],
    ['=TEXT(A2,"0.00")', '=TEXT(A3,"0.00")', 'text({#0}, "0.00")'],
    ['=WORKDAY(A2,5)', '=WORKDAY(A3,5)', 'workday({#0}, 5)'],
    ['=NETWORKDAYS(A2,B2)', '=NETWORKDAYS(A3,B3)', 'networkdays({#0}, {#1})'],
    ['=TRUNC(A2)', '=TRUNC(A3)', 'trunc({#0})'],
  ])('%s', (a, b, want) => {
    expect(column([a, b])).toEqual({ kind: 'formula', formula: want });
  });
});
