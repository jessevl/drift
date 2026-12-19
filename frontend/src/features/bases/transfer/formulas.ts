/**
 * @file formulas.ts
 * @description Translates the formulas of a workbook column into a Drift formula field: a column whose cells hold the same formula on every row (compared in relative R1C1 form), reading only cells of the same row, becomes a formula with `{Field}` references and the matching Drift functions. A lookup into another sheet (VLOOKUP, XLOOKUP, INDEX/MATCH) is reported as a link for the linked-bases import. Anything else (other rows, `$A$1` anchors, ranges, other sheets, a function Drift lacks) imports as values with a note.
 * Used by: the import session (column profiles).
 *
 * Function names are checked against the generated list of the formula language (shared/formula-functions.json) at
 * run time, so a function the language gains later starts translating without a change here.
 */
import { FUNCTION_NAMES } from '@/generated/formulaFunctions';
import { parseExcel, relativeForm, type CellRef, type XNode } from './excelFormula';

/** What a formula column becomes. Columns in `formula` are written `{#n}` (n is the table column), named at plan time. */
export type FormulaColumn =
  | { kind: 'formula'; formula: string }
  | { kind: 'lookup'; keyCol: number; sheet: string; matchCol: number; valueCol: number }
  | { kind: 'values'; note: string };

/** Excel functions and the Drift function they become (same arguments unless `TRANSLATE` says otherwise). */
const SAME_ARGS: Record<string, string> = {
  IF: 'if', IFS: 'ifs', AND: 'and', OR: 'or', NOT: 'not', ROUND: 'round', ROUNDUP: 'roundUp', ROUNDDOWN: 'roundDown', ABS: 'abs',
  MID: 'mid', LEN: 'len', UPPER: 'upper', LOWER: 'lower', TRIM: 'trim', CONCAT: 'concat', CONCATENATE: 'concat', TEXT: 'text',
  TODAY: 'today', NOW: 'now', YEAR: 'year', MONTH: 'month', DAY: 'day', EOMONTH: 'eomonth', EDATE: 'edate', IFERROR: 'ifError', ISERROR: 'isError',
  ISBLANK: 'isEmpty', MAX: 'max', MIN: 'min', AVERAGE: 'avg', SUM: 'sum', MOD: 'mod', POWER: 'pow', SQRT: 'sqrt', INT: 'floor',
  VALUE: 'toNumber', SUBSTITUTE: 'substitute', WORKDAY: 'workday', NETWORKDAYS: 'networkdays', DATE: 'date', EXP: 'exp',
  REPLACE: 'replace', REPT: 'repeat', SWITCH: 'switch', CEILING: 'ceil', FLOOR: 'floor', HOUR: 'hour', MINUTE: 'minute',
  TRUNC: 'trunc', SIGN: 'sign', PROPER: 'proper', LOG: 'log',
};

/** Functions whose ranges may be spread into a list of same-row cells. */
const LIST_FUNCTIONS = new Set(['SUM', 'MIN', 'MAX', 'AVERAGE', 'CONCAT', 'AND', 'OR']);

const DATEDIF_UNITS: Record<string, string> = { D: 'days', M: 'months', Y: 'years' };

class Untranslatable extends Error {}

/** The Drift spelling of a function name, if the formula language has it now. */
function driftFunction(name: string): string | null {
  const wanted = name.toLowerCase();
  return FUNCTION_NAMES.find((n) => n.toLowerCase() === wanted) ?? null;
}

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const OPS: Record<string, string> = { '=': '==', '<>': '!=' };

interface Origin {
  row: number;
  firstCol: number;
  width: number;
}

/** Writes one Excel tree as Drift formula text, or throws Untranslatable with the reason. */
function translate(node: XNode, at: Origin): string {
  const cell = (ref: CellRef): string => {
    if (ref.sheet) throw new Untranslatable('it reads another sheet');
    if (ref.rowAbs) throw new Untranslatable('it uses a fixed cell ($A$1)');
    if (ref.row !== at.row) throw new Untranslatable('it reads other rows');
    const col = ref.col - at.firstCol;
    if (col < 0 || col >= at.width) throw new Untranslatable('it reads a cell outside the table');
    return `{#${col}}`;
  };
  const spread = (n: XNode): string[] => {
    if (n.t !== 'range') return [translate(n, at)];
    if (n.from.sheet || n.from.row !== n.to.row || n.from.row !== at.row || n.from.rowAbs) throw new Untranslatable('it adds up a range of rows');
    const out: string[] = [];
    for (let c = Math.min(n.from.col, n.to.col); c <= Math.max(n.from.col, n.to.col); c++) out.push(cell({ ...n.from, col: c }));
    return out;
  };
  switch (node.t) {
    case 'num':
      return String(node.v);
    case 'str':
      return quote(node.v);
    case 'bool':
      return node.v ? 'true' : 'false';
    case 'ref':
      return cell(node.ref);
    case 'range':
      throw new Untranslatable('it reads a range');
    case 'empty':
      throw new Untranslatable('a function argument is left out');
    case 'unary':
      return node.op === '-' ? `-(${translate(node.x, at)})` : translate(node.x, at);
    case 'percent':
      return `(${translate(node.x, at)} / 100)`;
    case 'bin':
      return `(${translate(node.l, at)} ${OPS[node.op] ?? node.op} ${translate(node.r, at)})`;
    case 'call':
      return call(node.name, node.args, at, spread);
  }
}

function call(name: string, args: XNode[], at: Origin, spread: (n: XNode) => string[]): string {
  const fn = (drift: string, parts: string[]) => {
    const spelled = driftFunction(drift);
    if (!spelled) throw new Untranslatable(`it uses ${name}, which Drift formulas do not have yet`);
    return `${spelled}(${parts.join(', ')})`;
  };
  const one = (n: XNode) => translate(n, at);
  switch (name) {
    case 'TRUE':
      return 'true';
    case 'FALSE':
      return 'false';
    case 'LEFT':
    case 'RIGHT':
      return fn(name.toLowerCase(), [one(args[0] ?? { t: 'empty' }), args[1] ? one(args[1]) : '1']);
    case 'DATEDIF': {
      const unit = args[2]?.t === 'str' ? DATEDIF_UNITS[args[2].v.toUpperCase()] : undefined;
      if (!unit || !args[0] || !args[1]) throw new Untranslatable('it uses a DATEDIF unit Drift does not count in');
      return fn('dateDiff', [one(args[1]), one(args[0]), quote(unit)]);
    }
  }
  const drift = SAME_ARGS[name];
  if (!drift) throw new Untranslatable(`it uses ${name}, which Drift formulas do not have`);
  const parts = LIST_FUNCTIONS.has(name) ? args.flatMap(spread) : args.map(one);
  return fn(drift, parts);
}

/** A lookup into another sheet: VLOOKUP(key, Sheet!A:C, 3, FALSE), XLOOKUP(key, Sheet!A:A, Sheet!C:C), INDEX(Sheet!C:C, MATCH(key, Sheet!A:A, 0)), maybe inside IFERROR. */
function lookupOf(node: XNode, at: Origin): Extract<FormulaColumn, { kind: 'lookup' }> | null {
  if (node.t !== 'call') return null;
  if (node.name === 'IFERROR' && node.args[0]) return lookupOf(node.args[0], at);
  const keyCol = (n: XNode | undefined) => (n?.t === 'ref' && !n.ref.sheet && n.ref.row === at.row ? n.ref.col - at.firstCol : null);
  const sheetRange = (n: XNode | undefined) => (n?.t === 'range' && n.from.sheet && n.from.sheet === n.to.sheet ? n : null);
  const [a, b, c] = node.args;
  if (node.name === 'VLOOKUP') {
    const key = keyCol(a);
    const table = sheetRange(b);
    if (key === null || !table || c?.t !== 'num') return null;
    const start = Math.min(table.from.col, table.to.col);
    return { kind: 'lookup', keyCol: key, sheet: table.from.sheet as string, matchCol: start, valueCol: start + c.v - 1 };
  }
  if (node.name === 'XLOOKUP') {
    const key = keyCol(a);
    const match = sheetRange(b);
    const value = sheetRange(c);
    if (key === null || !match || !value || match.from.sheet !== value.from.sheet) return null;
    return { kind: 'lookup', keyCol: key, sheet: match.from.sheet as string, matchCol: match.from.col, valueCol: value.from.col };
  }
  if (node.name === 'INDEX' && b?.t === 'call' && b.name === 'MATCH') {
    const value = sheetRange(a);
    const key = keyCol(b.args[0]);
    const match = sheetRange(b.args[1]);
    if (key === null || !value || !match || value.from.sheet !== match.from.sheet) return null;
    return { kind: 'lookup', keyCol: key, sheet: match.from.sheet as string, matchCol: match.from.col, valueCol: value.from.col };
  }
  return null;
}

export interface FormulaCells {
  /** The A1 formula by grid row, for the column's data rows. */
  formulas: Record<number, string>;
  /** Data rows (grid rows) that hold a value or a formula. */
  filled: number;
  /** Grid column, and where the grid sits in the sheet. */
  col: number;
  firstRow: number;
  firstCol: number;
  width: number;
}

/** What a column of formulas becomes, or undefined when it has none. */
export function analyzeFormulas(cells: FormulaCells): FormulaColumn | undefined {
  const rows = Object.keys(cells.formulas).map(Number);
  if (rows.length === 0) return undefined;
  if (rows.length < cells.filled * 0.9) return { kind: 'values', note: 'only some of its rows hold a formula' };
  const sheetCol = cells.firstCol + cells.col;
  let shape: string | null = null;
  try {
    for (const g of rows) {
      const form = relativeForm(cells.formulas[g] as string, cells.firstRow + g, sheetCol);
      if (shape !== null && form !== shape) return { kind: 'values', note: 'its formula differs from row to row' };
      shape = form;
    }
    const first = rows[0] as number;
    const tree = parseExcel(cells.formulas[first] as string);
    const at: Origin = { row: cells.firstRow + first, firstCol: cells.firstCol, width: cells.width };
    const lookup = lookupOf(tree, at);
    if (lookup) return lookup;
    return { kind: 'formula', formula: translate(tree, at) };
  } catch (error) {
    if (error instanceof Untranslatable) return { kind: 'values', note: error.message };
    return { kind: 'values', note: 'its formula could not be read' };
  }
}
