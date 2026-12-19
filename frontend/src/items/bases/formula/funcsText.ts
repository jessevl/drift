/**
 * @file funcsText.ts
 * @description The text functions of the formula language, the twin of backend/internal/bases/formula/funcs_text.go: joining, case one character at a time with Go's simple mappings (so ß stays ß, İ lowers to i and a final sigma is not special), trimming with Go's white space, slicing by character, searching, splitting, the RE2 pattern functions, text() formats and conversion.
 * Used by: the function registry (funcs.ts).
 */
import type { Fn } from './evaluate';
import { clampInt, eager, firstErr, one, optNum, text1 } from './funcsCore';
import { compilePattern, regexText, replaceAllLiteral } from './regex';
import { formatText } from './textfmt';
import { NULL, bool, equal, err, isErr, list, num, str, toNum, toStr, trimText, type V } from './value';

const REPEAT_LIMIT = 10_000;

const chars = (s: string): string[] => Array.from(s);

function isAscii(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) > 127) return false;
  return true;
}
const utf8Length = (s: string): number => new TextEncoder().encode(s).length;

/** Go's unicode.ToUpper of one character: the simple mapping, which never makes two characters of one. */
function upperChar(c: string): string {
  const u = c.toUpperCase();
  if (chars(u).length === 1) return u;
  const cp = c.codePointAt(0) ?? 0;
  if (cp >= 0x1f80 && cp <= 0x1faf) return cp & 8 ? c : String.fromCodePoint(cp | 8);
  if (cp === 0x1fb3 || cp === 0x1fc3 || cp === 0x1ff3) return String.fromCodePoint(cp + 9);
  return c;
}

/** Go's unicode.ToLower of one character (only İ has a longer full mapping). */
function lowerChar(c: string): string {
  const l = c.toLowerCase();
  if (chars(l).length === 1) return l;
  return c === String.fromCodePoint(0x130) ? 'i' : c;
}

export const upperText = (s: string): string => (isAscii(s) ? s.toUpperCase() : chars(s).map(upperChar).join(''));
export const lowerText = (s: string): string => (isAscii(s) ? s.toLowerCase() : chars(s).map(lowerChar).join(''));

const isLetter = (c: string): boolean => /\p{L}/u.test(c);

/** The first letter of each run of letters upper-cased, the others lower-cased. */
function proper(s: string): string {
  let prev = false;
  return chars(s)
    .map((c) => {
      const letter = isLetter(c);
      const out = letter ? (prev ? lowerChar(c) : upperChar(c)) : c;
      prev = letter;
      return out;
    })
    .join('');
}

function text2(a: V[], f: (s: string, sub: string) => boolean): V {
  if (a.length !== 2) return err('#ERROR: this function takes two arguments');
  const s = toStr(a[0] as V);
  const sub = toStr(a[1] as V);
  if (s.e || sub.e) return (s.e ?? sub.e) as V;
  return bool(f(s.v, sub.v));
}

export function joinText(a: V[], sep: string): V {
  const parts: string[] = [];
  for (const v of a) {
    const s = toStr(v);
    if (s.e) return s.e;
    parts.push(s.v);
  }
  return str(parts.join(sep));
}

/** left and right: the first or last n characters of a text. */
function edge(pick: (r: string[], n: number) => string[]): Fn {
  return eager((a) => {
    if (a.length !== 2) return err('#ERROR: this function takes text and a count');
    const s = toStr(a[0] as V);
    const n = toNum(a[1] as V);
    if (s.e || n.e) return (s.e ?? n.e) as V;
    return str(pick(chars(s.v), clampInt(Math.max(0, n.v))).join(''));
  });
}

function regexFn(args: number, f: (re: RegExp, s: string, rest: V[]) => V): Fn {
  return eager((a) => {
    if (a.length !== args) return err(args === 3 ? '#ERROR: regexReplace needs text, a pattern and the replacement' : '#ERROR: this function needs text and a pattern');
    const s = toStr(a[0] as V);
    const pat = toStr(a[1] as V);
    if (s.e || pat.e) return (s.e ?? pat.e) as V;
    const tooLong = regexText(s.v);
    if (tooLong) return tooLong;
    const re = compilePattern(pat.v);
    if (!(re instanceof RegExp)) return re;
    return f(re, s.v, a.slice(2));
  });
}

export const TEXT_FUNCTIONS: Record<string, Fn> = {
  concat: eager((a) => joinText(a, '')),
  len: one((v) => {
    if (v.k === 'list') return num(v.l.length);
    const s = toStr(v);
    return s.e ?? num(chars(s.v).length);
  }),
  lower: text1((s) => str(lowerText(s))),
  upper: text1((s) => str(upperText(s))),
  proper: text1((s) => str(proper(s))),
  trim: text1((s) => str(trimText(s))),
  left: edge((r, n) => r.slice(0, n)),
  right: edge((r, n) => r.slice(Math.max(0, r.length - n))),
  mid: eager((a) => {
    if (a.length !== 3) return err('#ERROR: mid needs text, start and length');
    const s = toStr(a[0] as V);
    const start = toNum(a[1] as V);
    const count = toNum(a[2] as V);
    const e = firstErr(s.e, start.e, count.e);
    if (e) return e;
    const r = chars(s.v as string);
    const from = clampInt(Math.max(1, start.v as number)) - 1;
    if (from >= r.length || (count.v as number) <= 0) return str('');
    return str(r.slice(from, Math.min(r.length, from + clampInt(count.v as number))).join(''));
  }),
  padstart: eager((a) => {
    if (a.length < 2 || a.length > 3) return err('#ERROR: padStart needs text, a length and an optional pad text');
    const s = toStr(a[0] as V);
    const n = toNum(a[1] as V);
    const pad = a.length === 3 ? toStr(a[2] as V) : { v: ' ' };
    const e = firstErr(s.e, n.e, 'e' in pad ? pad.e : undefined);
    if (e) return e;
    if ((n.v as number) > REPEAT_LIMIT) return err('#NUM: the length is out of range');
    const missing = clampInt(n.v as number) - chars(s.v as string).length;
    const p = pad.v as string;
    if (missing <= 0 || p === '') return str(s.v as string);
    return str(chars(p.repeat(Math.floor(missing / chars(p).length) + 1)).slice(0, missing).join('') + (s.v as string));
  }),
  replace: eager((a) => {
    if (a.length !== 4) return err('#ERROR: replace needs text, start, length and the new text');
    const s = toStr(a[0] as V);
    const start = toNum(a[1] as V);
    const count = toNum(a[2] as V);
    const repl = toStr(a[3] as V);
    const e = firstErr(s.e, start.e, count.e, repl.e);
    if (e) return e;
    const r = chars(s.v as string);
    const from = Math.min(r.length, clampInt(Math.max(1, start.v as number)) - 1);
    const to = Math.min(r.length, from + clampInt(Math.max(0, count.v as number)));
    return str(r.slice(0, from).join('') + (repl.v as string) + r.slice(to).join(''));
  }),
  substitute: eager((a) => {
    if (a.length !== 3) return err('#ERROR: substitute needs text, old and new');
    const s = toStr(a[0] as V);
    const old = toStr(a[1] as V);
    const nw = toStr(a[2] as V);
    const e = firstErr(s.e, old.e, nw.e);
    if (e) return e;
    return str(old.v === '' ? (s.v as string) : (s.v as string).split(old.v as string).join(nw.v as string));
  }),
  contains: eager((a) => {
    if (a.length !== 2) return err('#ERROR: contains needs two arguments');
    const first = a[0] as V;
    if (first.k === 'list') return bool(first.l.some((item) => equal(item, a[1] as V)));
    return text2(a, (s, sub) => s.includes(sub));
  }),
  startswith: eager((a) => text2(a, (s, sub) => s.startsWith(sub))),
  endswith: eager((a) => text2(a, (s, sub) => s.endsWith(sub))),
  find: eager((a) => {
    if (a.length < 2 || a.length > 3) return err('#ERROR: find needs text, the text to find and an optional start');
    const s = toStr(a[0] as V);
    const needle = toStr(a[1] as V);
    const start = optNum(a, 2, 1);
    const e = firstErr(s.e, needle.e, start.e);
    if (e) return e;
    const r = chars(s.v as string);
    const from = clampInt(Math.max(1, start.v as number)) - 1;
    if (from > r.length) return num(0);
    const hay = r.slice(from).join('');
    const idx = hay.indexOf(needle.v as string);
    if (idx < 0) return num(0);
    return num(from + chars(hay.slice(0, idx)).length + 1);
  }),
  split: eager((a) => {
    if (a.length !== 2) return err('#ERROR: split needs text and a separator');
    const s = toStr(a[0] as V);
    const sep = toStr(a[1] as V);
    const e = firstErr(s.e, sep.e);
    if (e) return e;
    if (s.v === '') return list([]);
    return list(sep.v === '' ? chars(s.v as string).map(str) : (s.v as string).split(sep.v as string).map(str));
  }),
  join: eager((a) => {
    if (a.length < 1 || a.length > 2) return err('#ERROR: join needs a list and an optional separator');
    let sep = ', ';
    if (a.length === 2) {
      const s = toStr(a[1] as V);
      if (s.e) return s.e;
      sep = s.v;
    }
    const first = a[0] as V;
    return first.k === 'list' ? joinText(first.l, sep) : joinText([first], sep);
  }),
  regextest: regexFn(2, (re, s) => bool(re.test(s))),
  regexmatch: regexFn(2, (re, s) => {
    const m = re.exec(s);
    return m ? str(m[0]) : NULL;
  }),
  regexreplace: regexFn(3, (re, s, rest) => {
    const repl = toStr(rest[0] as V);
    return repl.e ?? str(replaceAllLiteral(re, s, repl.v));
  }),
  repeat: eager((a) => {
    if (a.length !== 2) return err('#ERROR: repeat needs text and a count');
    const s = toStr(a[0] as V);
    const n = toNum(a[1] as V);
    const e = firstErr(s.e, n.e);
    if (e) return e;
    if ((n.v as number) < 0 || (n.v as number) * utf8Length(s.v as string) > REPEAT_LIMIT) return err('#NUM: the repeat count is out of range');
    return str((s.v as string).repeat(Math.trunc(n.v as number)));
  }),
  totext: one((v) => {
    const s = toStr(v);
    return s.e ?? str(s.v);
  }),
  text: eager((a) => {
    if (a.length !== 2) return err('#ERROR: text needs a value and a format');
    const layout = toStr(a[1] as V);
    return layout.e ?? formatText(a[0] as V, layout.v);
  }),
  tonumber: one((v) => {
    const n = toNum(v);
    return isErr(n.e ?? NULL) ? (n.e as V) : num(n.v as number);
  }),
};
