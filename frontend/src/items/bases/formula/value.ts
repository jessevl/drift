/**
 * @file value.ts
 * @description The values of the formula language (empty, number, text, boolean, date, list, related row, error) and their conversions, equality, ordering and JSON form: the TypeScript twin of backend/internal/bases/formula/value.go. shared/formula-vectors.json keeps both sides identical.
 * Used by: the formula parser and evaluator, the cell conversion, the formula editor preview.
 */
import { SPACE } from './parse';
import { parseDate } from './dates';

export type V =
  | { k: 'null' }
  | { k: 'num'; n: number }
  | { k: 'str'; s: string }
  | { k: 'bool'; b: boolean }
  | { k: 'date'; s: string; end?: string }
  | { k: 'list'; l: V[] }
  | { k: 'row'; s: string; base: string }
  | { k: 'err'; e: string };

export const NULL: V = { k: 'null' };
export const num = (n: number): V => ({ k: 'num', n });
export const str = (s: string): V => ({ k: 'str', s });
export const bool = (b: boolean): V => ({ k: 'bool', b });
export const date = (s: string, end?: string): V => (end ? { k: 'date', s, end } : { k: 'date', s });
export const list = (l: V[]): V => ({ k: 'list', l });
export const row = (base: string, id: string): V => ({ k: 'row', s: id, base });
export const err = (e: string): V => ({ k: 'err', e });

export const isErr = (v: V): v is { k: 'err'; e: string } => v.k === 'err';

/** The code of an error value (`#DIV/0`, `#VALUE`, ...), the part before the colon. */
export function errCode(v: V): string {
  return v.k === 'err' ? (v.e.split(':')[0] ?? '').trim() : '';
}

export function isEmptyV(v: V): boolean {
  return v.k === 'null' || (v.k === 'str' && v.s === '') || (v.k === 'list' && v.l.length === 0);
}

const SPACE_RUN = new RegExp(`^(?:${SPACE.source})+|(?:${SPACE.source})+$`, 'gu');

/** White space and the byte order mark removed at both ends, the set Go's unicode.IsSpace sees. */
export const trimText = (s: string): string => s.replace(SPACE_RUN, '');

/** A number as a person reads it: no exponent, no trailing zeros (the shortest digits that read back, as Go writes them). */
export function formatNum(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (n === 0) return '0';
  const s = String(n);
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return s;
  const [, sign, lead, frac = '', expText] = m;
  const digits = (lead ?? '') + frac;
  const point = 1 + Number(expText);
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`;
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

const NUMBER_TEXT = /^-?[0-9]+(\.[0-9]+)?$/;

export type Conv<T> = { v: T; e?: undefined } | { v?: undefined; e: V };

export function toNum(v: V): Conv<number> {
  switch (v.k) {
    case 'num':
      return { v: v.n };
    case 'null':
      return { v: 0 };
    case 'bool':
      return { v: v.b ? 1 : 0 };
    case 'str': {
      const t = trimText(v.s);
      if (t === '') return { v: 0 };
      if (NUMBER_TEXT.test(t)) return { v: Number(t) };
      return { e: err(`#VALUE: ${v.s} is not a number`) };
    }
    case 'err':
      return { e: v };
  }
  return { e: err('#VALUE: expected a number') };
}

export function toStr(v: V): Conv<string> {
  switch (v.k) {
    case 'null':
      return { v: '' };
    case 'num':
      return { v: formatNum(v.n) };
    case 'str':
    case 'row':
      return { v: v.s };
    case 'bool':
      return { v: v.b ? 'true' : 'false' };
    case 'date':
      return { v: v.end ? `${v.s} – ${v.end}` : v.s };
    case 'list': {
      const parts: string[] = [];
      for (const item of v.l) {
        const c = toStr(item);
        if (c.e) return c;
        parts.push(c.v);
      }
      return { v: parts.join(', ') };
    }
  }
  return { e: v };
}

export function truthy(v: V): boolean {
  switch (v.k) {
    case 'bool':
      return v.b;
    case 'num':
      return v.n !== 0;
    case 'str':
    case 'date':
      return v.s !== '';
    case 'list':
      return v.l.length > 0;
    case 'row':
      return true;
  }
  return false;
}

/** Values that order by their characters. */
const textual = (v: V): v is Extract<V, { k: 'str' | 'date' | 'row' }> => v.k === 'str' || v.k === 'date' || v.k === 'row';

/** `=`: empty equals empty text and an empty list, and nothing equals 0 and false; a date or related row equals the text of its characters. */
export function equal(a: V, b: V): boolean {
  if (isEmptyV(a) && isEmptyV(b)) return true;
  if (a.k === 'null' && (b.k === 'num' || b.k === 'bool')) a = zeroLike(b);
  if (b.k === 'null' && (a.k === 'num' || a.k === 'bool')) b = zeroLike(a);
  if (((a.k === 'date' || a.k === 'row') && b.k === 'str') || (a.k === 'str' && (b.k === 'date' || b.k === 'row'))) return a.s === b.s;
  switch (a.k) {
    case 'num':
      return b.k === 'num' && a.n === b.n;
    case 'str':
      return b.k === 'str' && a.s === b.s;
    case 'date':
      return b.k === 'date' && a.s === b.s && (a.end ?? '') === (b.end ?? '');
    case 'row':
      return b.k === 'row' && a.s === b.s && a.base === b.base;
    case 'bool':
      return b.k === 'bool' && a.b === b.b;
    case 'list':
      return b.k === 'list' && a.l.length === b.l.length && a.l.every((x, i) => equal(x, b.l[i] ?? NULL));
  }
  return false;
}

function zeroLike(v: V): V {
  if (v.k === 'num') return num(0);
  if (v.k === 'bool') return bool(false);
  return str('');
}

const cmpNum = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);

/** Go's strings.Compare: by UTF-8 bytes, which is code point order (JavaScript's < compares UTF-16 units). */
export function cmpText(a: string, b: string): number {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.codePointAt(i) ?? 0;
    const y = b.codePointAt(i) ?? 0;
    if (x !== y) return x < y ? -1 : 1;
    if (x > 0xffff) i++;
  }
  return a.length < b.length ? -1 : a.length > b.length ? 1 : 0;
}

export function compare(a: V, b: V): Conv<number> {
  if (a.k === 'err') return { e: a };
  if (b.k === 'err') return { e: b };
  if (a.k === 'null' && b.k !== 'null') a = zeroLike(b);
  if (b.k === 'null' && a.k !== 'null') b = zeroLike(a);
  if (a.k === 'null' && b.k === 'null') return { v: 0 };
  if (a.k === 'num' && b.k === 'num') return { v: cmpNum(a.n, b.n) };
  if (textual(a) && textual(b)) return { v: cmpText(a.s, b.s) };
  if (a.k === 'bool' && b.k === 'bool') return { v: cmpNum(a.b ? 1 : 0, b.b ? 1 : 0) };
  return { e: err('#VALUE: these values cannot be compared') };
}

/** A hashable key for unique() and countUnique: equal values share it, and every empty value's key is ''. */
export function valueKey(v: V): string {
  switch (v.k) {
    case 'null':
      return '';
    case 'num':
      return v.n === 0 ? 'n0' : `n${v.n}`;
    case 'str':
      return v.s === '' ? '' : `s${v.s}`;
    case 'date':
      return v.end ? `d${v.s}/${v.end}` : `s${v.s}`;
    case 'bool':
      return v.b ? 'b1' : 'b0';
    case 'row':
      return `s${v.s}`;
    case 'list':
      return v.l.length === 0 ? '' : `[${v.l.map((x) => { const k = valueKey(x); return `${k.length}:${k}`; }).join('')}`;
  }
  return `e${v.e}`;
}

/** The stored form of a value, as in a row's `calc`. */
export function toJson(v: V): unknown {
  switch (v.k) {
    case 'num':
      return Number.isFinite(v.n) ? v.n : { $error: '#NUM' };
    case 'str':
    case 'row':
      return v.s;
    case 'bool':
      return v.b;
    case 'date':
      return v.end ? { start: v.s, end: v.end } : v.s;
    case 'list':
      return v.l.map(toJson);
    case 'err':
      return { $error: v.e };
  }
  return null;
}

/** Reads a stored calc value back. A text stays text (see fromJsonAs). */
export function fromJson(x: unknown): V {
  if (x === null || x === undefined) return NULL;
  if (typeof x === 'number') return num(x);
  if (typeof x === 'string') return str(x);
  if (typeof x === 'boolean') return bool(x);
  if (Array.isArray(x)) return list(x.map(fromJson));
  if (typeof x === 'object') {
    const o = x as Record<string, unknown>;
    if (typeof o.$error === 'string') return err(o.$error);
    if (typeof o.start === 'string') return date(o.start, typeof o.end === 'string' && o.end !== '' ? o.end : undefined);
  }
  return NULL;
}

/** Reads a stored calc value of a field whose result type is known: a date result reads back as a date. */
export function fromJsonAs(x: unknown, resultType: string | undefined): V {
  const v = fromJson(x);
  return resultType === 'date' ? asDate(v) : v;
}

function asDate(v: V): V {
  if (v.k === 'str' && parseDate(v.s)) return date(v.s);
  if (v.k === 'list') return list(v.l.map(asDate));
  return v;
}
