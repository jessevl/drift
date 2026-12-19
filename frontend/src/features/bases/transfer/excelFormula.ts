/**
 * @file excelFormula.ts
 * @description A small reader of Excel formulas (A1 style): the tokens and a syntax tree with Excel's precedence, cell and range references with their sheet and `$` anchors, and the relative R1C1 form that tells whether two cells hold "the same" formula.
 * Used by: the formula translation of the import (formulas.ts).
 */

export interface CellRef {
  sheet?: string;
  col: number;
  row: number;
  colAbs: boolean;
  rowAbs: boolean;
}

export type XNode =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'ref'; ref: CellRef }
  /** A range; a whole column (A:A) has rows -1. */
  | { t: 'range'; from: CellRef; to: CellRef }
  | { t: 'call'; name: string; args: XNode[] }
  | { t: 'unary'; op: string; x: XNode }
  | { t: 'percent'; x: XNode }
  | { t: 'bin'; op: string; l: XNode; r: XNode }
  | { t: 'empty' };

type Tok = { k: 'num' | 'str' | 'ref' | 'fn' | 'name' | 'op' | 'end'; s: string };

const SHEET = `(?:'((?:[^']|'')+)'|([A-Za-z0-9_.]+))!`;
const CELL = '(\\$?)([A-Za-z]{1,3})(\\$?)(\\d+)';
const RANGE_RE = new RegExp(`^(?:${SHEET})?${CELL}(?::${CELL})?`);
const COLS_RE = new RegExp(`^(?:${SHEET})?(\\$?)([A-Za-z]{1,3}):(\\$?)([A-Za-z]{1,3})(?![\\w(])`);

/** The 0-based index of a column name (A is 0). */
export function colIndex(name: string): number {
  let n = 0;
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const text = src.startsWith('=') ? src.slice(1) : src;
  while (i < text.length) {
    const rest = text.slice(i);
    const c = text[i] as string;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let s = '';
      while (j < text.length) {
        if (text[j] === '"' && text[j + 1] === '"') {
          s += '"';
          j += 2;
        } else if (text[j] === '"') break;
        else s += text[j++];
      }
      if (j >= text.length) throw new Error('unclosed text');
      out.push({ k: 'str', s });
      i = j + 1;
      continue;
    }
    const range = RANGE_RE.exec(rest) ?? COLS_RE.exec(rest);
    if (range && rest[range[0].length] !== '(') {
      out.push({ k: 'ref', s: range[0] });
      i += range[0].length;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)(E[-+]?\d+)?/i.exec(rest);
    if (num) {
      out.push({ k: 'num', s: num[0] });
      i += num[0].length;
      continue;
    }
    const fn = /^([A-Za-z_][A-Za-z0-9_.]*)\s*\(/.exec(rest);
    if (fn) {
      out.push({ k: 'fn', s: (fn[1] as string).toUpperCase().replace(/^_XLFN\.|^_XLWS\./, '') });
      i += fn[0].length;
      continue;
    }
    const name = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest);
    if (name) {
      out.push({ k: 'name', s: name[0].toUpperCase() });
      i += name[0].length;
      continue;
    }
    const op = /^(<>|<=|>=|[-+*/^&=<>%(),;])/.exec(rest);
    if (!op) throw new Error(`unexpected ${c}`);
    out.push({ k: 'op', s: op[0] });
    i += op[0].length;
  }
  out.push({ k: 'end', s: '' });
  return out;
}

function refOf(text: string): XNode {
  const sheetOf = (m: RegExpExecArray) => (m[1] !== undefined ? m[1].replace(/''/g, "'") : m[2]);
  const cell = RANGE_RE.exec(text);
  if (cell && cell[0] === text) {
    const sheet = sheetOf(cell);
    const at = (o: number): CellRef => ({ ...(sheet ? { sheet } : {}), colAbs: cell[o] === '$', col: colIndex(cell[o + 1] as string), rowAbs: cell[o + 2] === '$', row: Number(cell[o + 3]) - 1 });
    const from = at(3);
    return cell[7] !== undefined ? { t: 'range', from, to: at(7) } : { t: 'ref', ref: from };
  }
  const cols = COLS_RE.exec(text);
  if (!cols) throw new Error(`bad reference ${text}`);
  const sheet = sheetOf(cols);
  const col = (o: number): CellRef => ({ ...(sheet ? { sheet } : {}), colAbs: cols[o] === '$', col: colIndex(cols[o + 1] as string), rowAbs: true, row: -1 });
  return { t: 'range', from: col(3), to: col(5) };
}

/** Parses an Excel formula (with or without its leading "="). Throws on what it cannot read. */
export function parseExcel(src: string): XNode {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i] as Tok;
  const isOp = (s: string) => peek().k === 'op' && peek().s === s;
  const take = () => toks[i++] as Tok;
  const binary = (sub: () => XNode, ops: string[]) => (): XNode => {
    let l = sub();
    while (peek().k === 'op' && ops.includes(peek().s)) {
      const op = take().s;
      l = { t: 'bin', op, l, r: sub() };
    }
    return l;
  };
  const primary = (): XNode => {
    const tok = take();
    if (tok.k === 'num') return { t: 'num', v: Number(tok.s) };
    if (tok.k === 'str') return { t: 'str', v: tok.s };
    if (tok.k === 'ref') return refOf(tok.s);
    if (tok.k === 'name' && (tok.s === 'TRUE' || tok.s === 'FALSE')) return { t: 'bool', v: tok.s === 'TRUE' };
    if (tok.k === 'fn') {
      const args: XNode[] = [];
      if (isOp(')')) {
        take();
        return { t: 'call', name: tok.s, args };
      }
      for (;;) {
        args.push(isOp(',') || isOp(';') || isOp(')') ? { t: 'empty' } : compare());
        const sep = take();
        if (sep.k === 'op' && sep.s === ')') break;
        if (!(sep.k === 'op' && (sep.s === ',' || sep.s === ';'))) throw new Error('expected , or )');
      }
      return { t: 'call', name: tok.s, args };
    }
    if (tok.k === 'op' && tok.s === '(') {
      const x = compare();
      if (take().s !== ')') throw new Error('expected )');
      return x;
    }
    throw new Error(`unexpected ${tok.s || 'end'}`);
  };
  const postfix = (): XNode => {
    let x = primary();
    while (isOp('%')) {
      take();
      x = { t: 'percent', x };
    }
    return x;
  };
  const unary = (): XNode => (isOp('-') || isOp('+') ? { t: 'unary', op: take().s, x: unary() } : postfix());
  const power = binary(unary, ['^']);
  const product = binary(power, ['*', '/']);
  const sum = binary(product, ['+', '-']);
  const concat = binary(sum, ['&']);
  const compare = binary(concat, ['=', '<>', '<', '>', '<=', '>=']);
  const tree = compare();
  if (peek().k !== 'end') throw new Error('unexpected text after the formula');
  return tree;
}

/** A formula with each relative reference written as an offset from its own cell (R[0]C[-2]), so copies down a column compare equal. */
export function relativeForm(formula: string, row: number, col: number): string {
  const rc = (r: CellRef) => `${r.sheet ? `${r.sheet}!` : ''}R${r.row < 0 ? '' : r.rowAbs ? r.row + 1 : `[${r.row - row}]`}C${r.colAbs ? r.col + 1 : `[${r.col - col}]`}`;
  const walk = (n: XNode): string => {
    switch (n.t) {
      case 'ref':
        return rc(n.ref);
      case 'range':
        return `${rc(n.from)}:${rc(n.to)}`;
      case 'call':
        return `${n.name}(${n.args.map(walk).join(',')})`;
      case 'unary':
        return `${n.op}${walk(n.x)}`;
      case 'percent':
        return `${walk(n.x)}%`;
      case 'bin':
        return `(${walk(n.l)}${n.op}${walk(n.r)})`;
      case 'str':
        return JSON.stringify(n.v);
      case 'empty':
        return '';
      default:
        return String(n.v);
    }
  };
  return walk(parseExcel(formula));
}
