/**
 * @file rangeOps.test.ts
 * @description The spreadsheet's sort and fill as pure functions over the cells of a block.
 */
import { describe, expect, it } from 'vitest';
import { currentRegion, fillCells, hasContent, looksLikeHeader, sortRows, type RangeCell } from './rangeOps';

const n = (value: number): RangeCell => ({ value: { kind: 'number', value }, formula: null });
const t = (value: string): RangeCell => ({ value: { kind: 'text', value }, formula: null });
const f = (formula: string, value = 0): RangeCell => ({ value: { kind: 'number', value }, formula });
const empty: RangeCell = { value: { kind: 'empty' }, formula: null };
const shown = (cells: RangeCell[][]) => cells.map((row) => row.map((cell) => cell.formula ?? (cell.value.kind === 'empty' ? '' : String(cell.value.value))));

describe('sortRows', () => {
  it('sorts rows by the key column, numbers before text, empties last in both directions', () => {
    const rows = [[t('pear'), n(3)], [empty, n(9)], [t('Apple'), n(1)], [n(10), n(2)]];
    expect(shown(sortRows(rows, 0, 'ascending'))).toEqual([['10', '2'], ['Apple', '1'], ['pear', '3'], ['', '9']]);
    expect(shown(sortRows(rows, 0, 'descending'))).toEqual([['pear', '3'], ['Apple', '1'], ['10', '2'], ['', '9']]);
  });

  it('compares text case-insensitively and with numbers inside text in numeric order', () => {
    expect(shown(sortRows([[t('item 10')], [t('Item 9')], [t('item 1')]], 0, 'ascending'))).toEqual([['item 1'], ['Item 9'], ['item 10']]);
  });

  it('keeps the order of ties', () => {
    expect(shown(sortRows([[n(1), t('a')], [n(0), t('b')], [n(1), t('c')]], 0, 'ascending'))).toEqual([['0', 'b'], ['1', 'a'], ['1', 'c']]);
  });

  it('moves formulas with their row and shifts their relative references', () => {
    const rows = [[n(5), f('A1*2', 10)], [n(1), f('A2*2', 2)]];
    expect(shown(sortRows(rows, 0, 'ascending'))).toEqual([['1', 'A1*2'], ['5', 'A2*2']]);
  });
});

describe('looksLikeHeader', () => {
  it('takes an all-text first row over numbers as a header', () => {
    expect(looksLikeHeader([[t('Name'), t('Amount')], [t('Rent'), n(900)]])).toBe(true);
  });
  it('does not when the first row has a number or every row is text', () => {
    expect(looksLikeHeader([[t('Name'), n(1)], [t('Rent'), n(900)]])).toBe(false);
    expect(looksLikeHeader([[t('b')], [t('a')]])).toBe(false);
    expect(looksLikeHeader([[t('only')]])).toBe(false);
  });
});

describe('fillCells', () => {
  it('copies the first row down, shifting formulas and clearing under empty sources', () => {
    const block = [[n(7), f('A1+1'), empty], [n(0), n(0), n(4)], [empty, empty, n(5)]];
    expect(shown(fillCells(block, 'down'))).toEqual([['7', 'A1+1', ''], ['7', 'A2+1', ''], ['7', 'A3+1', '']]);
  });
  it('copies the first column right', () => {
    expect(shown(fillCells([[f('$A1+B$1'), empty, empty]], 'right'))).toEqual([['$A1+B$1', '$A1+C$1', '$A1+D$1']]);
  });
});

describe('hasContent', () => {
  it('tells a filled block from an empty one', () => {
    expect(hasContent([[empty, empty]])).toBe(false);
    expect(hasContent([[empty, n(0)]])).toBe(true);
  });
});

describe('currentRegion', () => {
  it('grows a cell into its filled block, diagonals included, and stops at blank rows and columns', () => {
    const grid = [
      [empty, empty, empty, empty, empty, empty],
      [empty, t('a'), t('b'), empty, empty, n(9)],
      [empty, n(1), n(2), empty, empty, empty],
      [empty, empty, empty, n(3), empty, empty],
      [empty, empty, empty, empty, empty, empty],
    ];
    const { rect, open } = currentRegion(grid, { row: 2, col: 1 });
    expect(rect).toEqual({ top: 1, left: 1, bottom: 3, right: 3 });
    expect(open).toEqual({ up: false, down: false, left: false, right: false });
  });
  it('reports the sides where the block runs to the edge of what was read', () => {
    const { open } = currentRegion([[n(1), n(2)], [n(3), n(4)]], { row: 0, col: 0 });
    expect(open).toEqual({ up: true, down: true, left: true, right: true });
  });
});
