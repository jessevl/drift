/**
 * @file parse.ts
 * @description The lexer and parser of the formula language, the twin of backend/internal/bases/formula/parse.go: `{Field}` references, bare field names, numbers (`1e3`, `.5`), texts, operators with the same precedence, function calls, method calls and field access with a dot, and lambdas with one or more parameters. Also `refsOf` (the field references, for dependencies, cycle checks and renames), `bareRefs` (where bare field names sit, so saving can turn them into ids), `usesNow`, and `tokenizeLoose` for the editor's highlighting, which never throws.
 * Used by: the evaluator, the type inference, the formula editor, the cycle check.
 *
 * Precedence, lowest first: `||`, `&&`, comparisons, `&`, `+ -`, `* / %`, `^` (right associative), unary `- !`, then
 * `.` access and calls. A syntax error is a FormulaSyntaxError with the character offset it was found at.
 */

export type Node =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'ref'; name: string; bare: boolean; pos: number; end: number }
  | { t: 'unary'; op: string; x: Node }
  | { t: 'bin'; op: string; l: Node; r: Node }
  | { t: 'call'; name: string; args: Node[] }
  | { t: 'lambda'; params: string[]; body: Node }
  | { t: 'member'; x: Node; name: string };

export const MAX_DEPTH = 64;

export interface Token {
  kind: 'num' | 'str' | 'ref' | 'ident' | 'op' | 'eof' | 'bad';
  text: string;
  num: number;
  /** Character offsets in the source (for highlighting). */
  start: number;
  end: number;
}

/** A syntax error and where it is (character offsets), for the editor's underline. */
export class FormulaSyntaxError extends Error {
  constructor(
    message: string,
    readonly start: number,
    readonly end: number,
  ) {
    super(message);
    this.name = 'FormulaSyntaxError';
  }
}

const isLetter = (c: string): boolean => /\p{L}/u.test(c);
const isNd = (c: string): boolean => /\p{Nd}/u.test(c);
const isDigit = (c: string): boolean => c >= '0' && c <= '9';
/** Go's unicode.IsSpace plus the byte order mark: the white space between tokens and what trim() removes. */
export const SPACE = /[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/u;
const isSpace = (c: string): boolean => SPACE.test(c);

/** The end of a number starting at i (a digit, or a point followed by a digit): digits, a fraction, an exponent. */
function numberEnd(rs: string[], i: number): number {
  while (i < rs.length && isDigit(rs[i] ?? '')) i++;
  if (i + 1 < rs.length && rs[i] === '.' && isDigit(rs[i + 1] ?? '')) {
    i++;
    while (i < rs.length && isDigit(rs[i] ?? '')) i++;
  }
  if (rs[i] === 'e' || rs[i] === 'E') {
    let j = i + 1;
    if (rs[j] === '+' || rs[j] === '-') j++;
    if (isDigit(rs[j] ?? '')) {
      while (j < rs.length && isDigit(rs[j] ?? '')) j++;
      i = j;
    }
  }
  return i;
}

/**
 * Splits a formula into tokens. Strict mode throws a FormulaSyntaxError on an unclosed text or reference and on a
 * stray character; loose mode (the editor) returns them as tokens that run to the end, and stray characters as `bad`.
 */
function lex(src: string, loose: boolean): Token[] {
  const rs = Array.from(src);
  const out: Token[] = [];
  let i = 0;
  const push = (kind: Token['kind'], text: string, start: number, end: number, n = 0) => out.push({ kind, text, num: n, start, end });
  while (i < rs.length) {
    const c = rs[i] ?? '';
    if (isSpace(c)) {
      i++;
    } else if (isDigit(c) || (c === '.' && isDigit(rs[i + 1] ?? ''))) {
      const start = i;
      i = numberEnd(rs, i);
      const text = rs.slice(start, i).join('');
      push('num', text, start, i, Number(text));
    } else if (c === '"' || c === "'") {
      const start = i;
      i++;
      let b = '';
      let closed = false;
      while (i < rs.length) {
        const d = rs[i] ?? '';
        if (d === '\\' && i + 1 < rs.length) {
          const e = rs[i + 1] ?? '';
          b += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          i += 2;
          continue;
        }
        if (d === c) {
          closed = true;
          i++;
          break;
        }
        b += d;
        i++;
      }
      if (!closed && !loose) throw new FormulaSyntaxError(`the text starting at ${start} is not closed`, start, rs.length);
      push('str', b, start, i);
    } else if (c === '{') {
      const start = i;
      i++;
      let b = '';
      while (i < rs.length && rs[i] !== '}') b += rs[i++];
      if (i >= rs.length && !loose) throw new FormulaSyntaxError(`the field reference at ${start} is not closed`, start, rs.length);
      if (i < rs.length) i++;
      push('ref', b.trim(), start, i);
    } else if (isLetter(c) || c === '_') {
      const start = i;
      while (i < rs.length && (isLetter(rs[i] ?? '') || isNd(rs[i] ?? '') || rs[i] === '_')) i++;
      push('ident', rs.slice(start, i).join(''), start, i);
    } else {
      const two = i + 1 < rs.length ? c + (rs[i + 1] ?? '') : '';
      if (['||', '&&', '==', '!=', '<=', '>=', '=>'].includes(two)) {
        push('op', two, i, i + 2);
        i += 2;
      } else if ('+-*/%^&!()<>=,.'.includes(c)) {
        push('op', c, i, i + 1);
        i++;
      } else if (loose) {
        push('bad', c, i, i + 1);
        i++;
      } else {
        throw new FormulaSyntaxError(`unexpected "${c}" at ${i}`, i, i + 1);
      }
    }
  }
  push('eof', '', rs.length, rs.length);
  return out;
}

/** Splits a formula into tokens; throws a FormulaSyntaxError on bad input. */
export const tokenize = (src: string): Token[] => lex(src, false);

/** Tokens for highlighting: never throws, so colors stay right through an unclosed text while typing. */
export const tokenizeLoose = (src: string): Token[] => lex(src, true);

class Parser {
  private i = 0;
  private depth = 0;
  constructor(private readonly toks: Token[]) {}

  peek(): Token {
    return this.toks[this.i] as Token;
  }
  next(): Token {
    const t = this.peek();
    if (t.kind !== 'eof') this.i++;
    return t;
  }
  isOp(s: string): boolean {
    const t = this.peek();
    return t.kind === 'op' && t.text === s;
  }
  fail(msg: string, at: Token = this.peek()): never {
    throw new FormulaSyntaxError(msg, at.start, Math.max(at.end, at.start + 1));
  }

  binary(sub: () => Node, ops: string[]): Node {
    let l = sub();
    for (;;) {
      const matched = ops.find((o) => this.isOp(o));
      if (!matched) return l;
      this.next();
      l = { t: 'bin', op: matched, l, r: sub() };
    }
  }

  or = (): Node => {
    if (++this.depth > MAX_DEPTH) this.fail('the formula is nested too deeply');
    try {
      return this.binary(this.and, ['||']);
    } finally {
      this.depth--;
    }
  };
  and = (): Node => this.binary(this.cmp, ['&&']);
  cmp = (): Node => this.binary(this.concat, ['==', '=', '!=', '<=', '>=', '<', '>']);
  concat = (): Node => this.binary(this.add, ['&']);
  add = (): Node => this.binary(this.mul, ['+', '-']);
  mul = (): Node => this.binary(this.unary, ['*', '/', '%']);

  unary = (): Node => {
    if (this.isOp('-') || this.isOp('!')) {
      const op = this.next().text;
      return { t: 'unary', op, x: this.unary() };
    }
    return this.pow();
  };

  pow(): Node {
    const base = this.postfix();
    if (this.isOp('^')) {
      this.next();
      return { t: 'bin', op: '^', l: base, r: this.unary() };
    }
    return base;
  }

  /** `.name` field access and `.fn(args)` method calls, which pass the value as the first argument. */
  postfix(): Node {
    let x = this.primary();
    while (this.isOp('.')) {
      this.next();
      const t = this.next();
      if (t.kind !== 'ident' && t.kind !== 'ref') this.fail(`expected a field or function name after . at ${t.start}`, t);
      if (t.kind === 'ident' && this.isOp('(')) {
        this.next();
        x = { t: 'call', name: t.text.toLowerCase(), args: [x, ...this.args(t.text)] };
        continue;
      }
      x = { t: 'member', x, name: t.text };
    }
    return x;
  }

  args(name: string): Node[] {
    const args: Node[] = [];
    if (!this.isOp(')')) {
      for (;;) {
        args.push(this.or());
        if (!this.isOp(',')) break;
        this.next();
      }
    }
    if (!this.isOp(')')) this.fail(`expected ) after the arguments of ${name}`);
    this.next();
    return args;
  }

  /** The parameters of a `(a, b) => ...` lambda starting at the current `(`, consumed through `=>`, or null. */
  lambdaParams(): string[] | null {
    const params: string[] = [];
    let j = this.i + 1;
    for (;;) {
      const t = this.toks[j];
      if (!t || t.kind !== 'ident') return null;
      params.push(t.text);
      j++;
      const comma = this.toks[j];
      if (comma && comma.kind === 'op' && comma.text === ',') {
        j++;
        continue;
      }
      break;
    }
    const close = this.toks[j];
    const arrow = this.toks[j + 1];
    if (close?.kind === 'op' && close.text === ')' && arrow?.kind === 'op' && arrow.text === '=>') {
      this.i = j + 2;
      return params;
    }
    return null;
  }

  primary(): Node {
    if (this.isOp('(')) {
      const params = this.lambdaParams();
      if (params) return { t: 'lambda', params, body: this.or() };
    }
    const t = this.next();
    switch (t.kind) {
      case 'num':
        return { t: 'num', v: t.num };
      case 'str':
        return { t: 'str', v: t.text };
      case 'ref':
        if (t.text === '') this.fail(`an empty field reference at ${t.start}`, t);
        return { t: 'ref', name: t.text, bare: false, pos: t.start, end: t.end };
      case 'ident': {
        if (this.isOp('=>')) {
          this.next();
          return { t: 'lambda', params: [t.text], body: this.or() };
        }
        if (this.isOp('(')) {
          this.next();
          return { t: 'call', name: t.text.toLowerCase(), args: this.args(t.text) };
        }
        const lower = t.text.toLowerCase();
        if (lower === 'true') return { t: 'bool', v: true };
        if (lower === 'false') return { t: 'bool', v: false };
        return { t: 'ref', name: t.text, bare: true, pos: t.start, end: t.end };
      }
      case 'op':
        if (t.text === '(') {
          const n = this.or();
          if (!this.isOp(')')) this.fail(`expected ) at ${this.peek().start}`);
          this.next();
          return n;
        }
    }
    return this.fail(`unexpected "${t.text}" at ${t.start}`, t);
  }
}

/** Reads a formula. Throws a FormulaSyntaxError for a syntax error. */
export function parse(src: string): Node {
  if (src.trim() === '') throw new FormulaSyntaxError('the formula is empty', 0, 0);
  const p = new Parser(tokenize(src));
  const n = p.or();
  const rest = p.peek();
  if (rest.kind !== 'eof') throw new FormulaSyntaxError(`unexpected "${rest.text}" at ${rest.start}`, rest.start, rest.end);
  return n;
}

type RefNode = Extract<Node, { t: 'ref' }>;

/** Calls f for every field reference (not a lambda parameter or let name) in source order. */
function walkRefs(x: Node, bound: ReadonlySet<string>, f: (r: RefNode) => void): void {
  switch (x.t) {
    case 'ref':
      if (!(x.bare && bound.has(x.name))) f(x);
      break;
    case 'unary':
      walkRefs(x.x, bound, f);
      break;
    case 'bin':
      walkRefs(x.l, bound, f);
      walkRefs(x.r, bound, f);
      break;
    case 'member':
      walkRefs(x.x, bound, f);
      break;
    case 'call':
      if (x.name === 'let') {
        let inner = bound;
        for (let i = 0; i + 1 < x.args.length; i += 2) {
          walkRefs(x.args[i + 1] as Node, inner, f);
          const name = x.args[i];
          if (name?.t === 'ref' && name.bare) inner = new Set([...inner, name.name]);
        }
        if (x.args.length % 2 === 1) walkRefs(x.args[x.args.length - 1] as Node, inner, f);
        break;
      }
      x.args.forEach((a) => walkRefs(a, bound, f));
      break;
    case 'lambda':
      walkRefs(x.body, new Set([...bound, ...x.params]), f);
      break;
  }
}

/** The field references of a formula (the text inside `{}` and bare field names), each once, in order of first use. */
export function refsOf(n: Node): string[] {
  const out: string[] = [];
  walkRefs(n, new Set(), (r) => {
    if (!out.includes(r.name)) out.push(r.name);
  });
  return out;
}

/** The bare-word field references with their character offsets, for rewriting them as `{id}`. */
export function bareRefs(n: Node): { name: string; start: number; end: number }[] {
  const out: { name: string; start: number; end: number }[] = [];
  walkRefs(n, new Set(), (r) => {
    if (r.bare) out.push({ name: r.name, start: r.pos, end: r.end });
  });
  return out;
}

/** Whether a formula calls now() or today(), so its value changes with the clock. */
export function usesNow(n: Node): boolean {
  switch (n.t) {
    case 'unary':
      return usesNow(n.x);
    case 'bin':
      return usesNow(n.l) || usesNow(n.r);
    case 'member':
      return usesNow(n.x);
    case 'call':
      return n.name === 'now' || n.name === 'today' || n.args.some(usesNow);
    case 'lambda':
      return usesNow(n.body);
  }
  return false;
}
