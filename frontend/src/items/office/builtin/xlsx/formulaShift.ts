/**
 * @file formulaShift.ts
 * @description Moves a spreadsheet formula from one cell to another the way Excel does when it fills or sorts: relative A1 references shift by the move, `$`-anchored parts stay, and a reference pushed off the sheet becomes `#REF!`. Strings, quoted sheet names, structured references (`Table1[Col]`), function names and defined names are left alone.
 *
 * The engine has its own translator, but it is not reachable from the worker-backed editor, so Drift's sort and fill commands use this one.
 * Used by: the spreadsheet data commands (dataPlugin, sortRows, fillCells).
 */

const MAX_ROW = 1_048_576;
const MAX_COL = 16_384;
/** A character that can sit inside a name or a number; a reference must not start or end next to one. */
const WORD = /[A-Za-z0-9_.$\\]/;

const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)([0-9]{1,7})/;
const COLS = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(!])/;
const ROWS = /^(\$?)([0-9]{1,7}):(\$?)([0-9]{1,7})(?![A-Za-z0-9_.(!])/;
const NUMBER = /^[0-9]*\.?[0-9]+(?:[eE][+-]?[0-9]+)?/;
const NAME = /^[A-Za-z0-9_.\\]+/;

function colNumber(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function colLetters(n: number): string {
  let out = '';
  for (let rest = n; rest > 0; rest = Math.floor((rest - 1) / 26)) out = String.fromCharCode(65 + ((rest - 1) % 26)) + out;
  return out;
}

/** One shifted part (a row number or a column number), or null when it leaves the sheet. */
function shiftPart(value: number, anchored: boolean, delta: number, max: number): number | null {
  if (anchored) return value;
  const next = value + delta;
  return next < 1 || next > max ? null : next;
}

/** Copies a quoted run (`"text"` or `'sheet name'`, a doubled quote escapes) starting at `start`; returns the end index. */
function quotedEnd(formula: string, start: number): number {
  const quote = formula[start];
  let i = start + 1;
  while (i < formula.length) {
    if (formula[i] === quote) {
      if (formula[i + 1] === quote) i += 2;
      else return i + 1;
    } else i += 1;
  }
  return formula.length;
}

/** The end of a bracketed run (`[...]`, nested), for structured references and external workbook indexes. */
function bracketEnd(formula: string, start: number): number {
  let depth = 0;
  for (let i = start; i < formula.length; i += 1) {
    if (formula[i] === '[') depth += 1;
    else if (formula[i] === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return formula.length;
}

/**
 * The formula (without its leading `=`) as it reads after moving `rows` down and `cols` right.
 * A moved reference that would leave the sheet is written `#REF!`, as Excel does.
 */
export function shiftFormula(formula: string, rows: number, cols: number): string {
  if (rows === 0 && cols === 0) return formula;
  let out = '';
  let i = 0;
  while (i < formula.length) {
    const ch = formula.charAt(i);
    if (ch === '"' || ch === "'") {
      const end = quotedEnd(formula, i);
      out += formula.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '[') {
      const end = bracketEnd(formula, i);
      out += formula.slice(i, end);
      i = end;
      continue;
    }
    const atBoundary = i === 0 || !WORD.test(formula[i - 1] ?? '');
    if (atBoundary && /[A-Za-z$0-9]/.test(ch)) {
      const rest = formula.slice(i);
      const cols$ = COLS.exec(rest);
      if (cols$) {
        const a = shiftPart(colNumber(cols$[2] ?? ''), cols$[1] === '$', cols, MAX_COL);
        const b = shiftPart(colNumber(cols$[4] ?? ''), cols$[3] === '$', cols, MAX_COL);
        out += a === null || b === null ? '#REF!' : `${cols$[1]}${colLetters(a)}:${cols$[3]}${colLetters(b)}`;
        i += cols$[0].length;
        continue;
      }
      const rows$ = ROWS.exec(rest);
      if (rows$) {
        const a = shiftPart(Number(rows$[2] ?? ''), rows$[1] === '$', rows, MAX_ROW);
        const b = shiftPart(Number(rows$[4] ?? ''), rows$[3] === '$', rows, MAX_ROW);
        out += a === null || b === null ? '#REF!' : `${rows$[1]}${a}:${rows$[3]}${b}`;
        i += rows$[0].length;
        continue;
      }
      const cell = CELL.exec(rest);
      const after = cell ? rest[cell[0].length] : undefined;
      if (cell && colNumber(cell[2] ?? '') <= MAX_COL && (after === undefined || !/[A-Za-z0-9_.(!]/.test(after))) {
        const col = shiftPart(colNumber(cell[2] ?? ''), cell[1] === '$', cols, MAX_COL);
        const row = shiftPart(Number(cell[4] ?? ''), cell[3] === '$', rows, MAX_ROW);
        out += col === null || row === null ? '#REF!' : `${cell[1]}${colLetters(col)}${cell[3]}${row}`;
        i += cell[0].length;
        continue;
      }
      // Not a reference: copy the whole name or number so a reference is never matched inside it.
      const word = ch === '$' ? null : /[0-9.]/.test(ch) ? NUMBER.exec(rest) : NAME.exec(rest);
      const length = word ? word[0].length : 1;
      out += rest.slice(0, length);
      i += length;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}
