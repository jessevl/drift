/**
 * @file evaluate.ts
 * @description The formula evaluator in TypeScript, the twin of backend/internal/bases/formula/eval.go: operators (with date ± days), short-circuit logic, lambdas, field access over related rows, the depth guard, and `runFormula` with a parse cache. The functions live in funcs.ts and its family files. The server is the authority; this copy shows a formula's value at once while editing and offline, and powers the editor's live preview. shared/formula-vectors.json holds the cases both sides must agree on.
 * Used by: the cell values of formula fields, the formula editor, the offline lookups and rollups.
 *
 * An evaluation never throws: a failure is an error value that flows through the rest of the formula. Text positions
 * are 1-based and count characters; list positions are 0-based; dates are UTC; today() reads the base's zone.
 */
import { MAX_DEPTH, parse, type Node } from './parse';
import { addUnits, dateOf, formatIso, isParsed } from './dates';
import { NULL, bool, compare, date, equal, err, isErr, list, num, str, toNum, toStr, truthy, type V } from './value';
import { FUNCTIONS } from './funcs';

export type RowValue = Extract<V, { k: 'row' }>;

export interface Env {
  /** The current time in milliseconds (UTC), for now() and today(). */
  now: number;
  /** The base's IANA time zone, the day today() returns (UTC when unset). */
  zone?: string;
  /** The value of a field reference (the text inside `{}` or a bare name), or undefined when there is no such field. */
  ref?: (name: string) => V | undefined;
  /** A field (by name or id) of a related row, or undefined when the row's base has no such field. */
  member?: (row: RowValue, name: string) => V | undefined;
}

/** A name bound by a lambda or let; the chain is shared, so binding is one allocation. */
interface Local {
  name: string;
  v: V;
  next: Local | undefined;
}

/** One evaluation: the environment, the bound names and the shared depth counter. */
export interface Ctx {
  env: Env;
  locals: Local | undefined;
  depth: { n: number };
}

export type Fn = (ctx: Ctx, args: Node[]) => V;

export const withLocal = (ctx: Ctx, name: string, v: V): Ctx => ({ env: ctx.env, locals: { name, v, next: ctx.locals }, depth: ctx.depth });

function lookup(ctx: Ctx, name: string): V | undefined {
  for (let l = ctx.locals; l; l = l.next) if (l.name === name) return l.v;
  return undefined;
}

/** A field of a related row, or of every row of a list (a field holding a list adds its items). */
function member(ctx: Ctx, x: V, name: string): V {
  switch (x.k) {
    case 'null':
      return NULL;
    case 'row': {
      if (!ctx.env.member) return err('#REF: related rows are not available here');
      return ctx.env.member(x, name) ?? err(`#NAME: unknown field ${name} in the related rows`);
    }
    case 'list': {
      const out: V[] = [];
      for (const item of x.l) {
        const v = member(ctx, item, name);
        if (isErr(v)) return v;
        if (v.k === 'list') out.push(...v.l);
        else out.push(v);
      }
      return list(out);
    }
  }
  return err(`#VALUE: .${name} needs a related row`);
}

/** A date plus or minus whole days, or a date minus a date (days, with a fraction for times); null when no side is a date. */
function dateArith(op: string, l: V, r: V): V | null {
  if (l.k === 'date' && r.k === 'date' && op === '-') {
    const a = dateOf(l);
    const b = dateOf(r);
    if (!isParsed(a)) return a;
    if (!isParsed(b)) return b;
    return num((a.ms - b.ms) / 86_400_000);
  }
  if ((l.k === 'date' && r.k !== 'date') || (l.k !== 'date' && r.k === 'date' && op === '+')) {
    const [d, n] = l.k === 'date' ? [l, r] : [r, l];
    const t = dateOf(d);
    if (!isParsed(t)) return t;
    const days = toNum(n);
    if (days.e) return days.e;
    const shift = Math.trunc(op === '-' ? -days.v : days.v);
    return date(formatIso(addUnits(t.ms, shift, 'day') ?? t.ms, t.hasTime));
  }
  return null;
}

function evalBinary(n: Extract<Node, { t: 'bin' }>, ctx: Ctx): V {
  if (n.op === '&&' || n.op === '||') {
    const l = evalIn(n.l, ctx);
    if (isErr(l)) return l;
    if ((n.op === '&&' && !truthy(l)) || (n.op === '||' && truthy(l))) return bool(truthy(l));
    const r = evalIn(n.r, ctx);
    return isErr(r) ? r : bool(truthy(r));
  }
  const l = evalIn(n.l, ctx);
  if (isErr(l)) return l;
  const r = evalIn(n.r, ctx);
  if (isErr(r)) return r;
  switch (n.op) {
    case '=':
    case '==':
      return bool(equal(l, r));
    case '!=':
      return bool(!equal(l, r));
    case '<':
    case '<=':
    case '>':
    case '>=': {
      const c = compare(l, r);
      if (c.e) return c.e;
      return bool(n.op === '<' ? c.v < 0 : n.op === '<=' ? c.v <= 0 : n.op === '>' ? c.v > 0 : c.v >= 0);
    }
    case '&': {
      const a = toStr(l);
      const b = toStr(r);
      return a.e ?? b.e ?? str((a.v as string) + (b.v as string));
    }
    case '+':
    case '-': {
      const d = dateArith(n.op, l, r);
      if (d) return d;
    }
  }
  const a = toNum(l);
  const b = toNum(r);
  if (a.e || b.e) return (a.e ?? b.e) as V;
  const x = a.v as number;
  const y = b.v as number;
  switch (n.op) {
    case '+':
      return num(x + y);
    case '-':
      return num(x - y);
    case '*':
      return num(x * y);
    case '/':
      return y === 0 ? err('#DIV/0') : num(x / y);
    case '%':
      return y === 0 ? err('#DIV/0') : num(x % y);
    case '^':
      return numResult(Math.pow(x, y));
  }
  return err(`#ERROR: unknown operator ${n.op}`);
}

export function numResult(f: number): V {
  return Number.isFinite(f) ? num(f) : err('#NUM: the result is not a number');
}

/** Evaluates a node within an evaluation (functions call this for their arguments). */
export function evalIn(n: Node, ctx: Ctx): V {
  if (++ctx.depth.n > MAX_DEPTH) {
    ctx.depth.n--;
    return err('#ERROR: the formula is nested too deeply');
  }
  try {
    switch (n.t) {
      case 'num':
        return num(n.v);
      case 'str':
        return str(n.v);
      case 'bool':
        return bool(n.v);
      case 'ref': {
        if (n.bare) {
          const local = lookup(ctx, n.name);
          if (local) return local;
        }
        return ctx.env.ref?.(n.name) ?? err(`#NAME: unknown field or name ${n.name}`);
      }
      case 'unary': {
        const x = evalIn(n.x, ctx);
        if (isErr(x)) return x;
        if (n.op === '!') return bool(!truthy(x));
        const f = toNum(x);
        return f.e ?? num(-(f.v as number));
      }
      case 'bin':
        return evalBinary(n, ctx);
      case 'member': {
        const x = evalIn(n.x, ctx);
        return isErr(x) ? x : member(ctx, x, n.name);
      }
      case 'call': {
        const fn = FUNCTIONS[n.name];
        return fn ? fn(ctx, n.args) : err(`#NAME: unknown function ${n.name}`);
      }
      case 'lambda':
        return err('#ERROR: a lambda can only be an argument of a list function');
    }
  } finally {
    ctx.depth.n--;
  }
}

/** Evaluates a parsed formula. A lambda on its own is an error. */
export function evalNode(n: Node, env: Env): V {
  try {
    return evalIn(n, { env, locals: undefined, depth: { n: 0 } });
  } catch (e) {
    return err(`#ERROR: ${e instanceof Error ? e.message : 'the formula failed'}`);
  }
}

const parsed = new Map<string, Node | Error>();

/** A formula parsed once per expression text (bounded; it starts over past 2,000 expressions). */
export function parseCached(src: string): Node | Error {
  let hit = parsed.get(src);
  if (hit === undefined) {
    try {
      hit = parse(src);
    } catch (e) {
      hit = e instanceof Error ? e : new Error('invalid formula');
    }
    if (parsed.size >= 2000) parsed.clear();
    parsed.set(src, hit);
  }
  return hit;
}

/** Parses (through the cache) and evaluates in one step; a syntax error is an error value. */
export function runFormula(src: string, env: Env): V {
  const node = parseCached(src);
  return node instanceof Error ? err(`#SYNTAX: ${node.message}`) : evalNode(node, env);
}
