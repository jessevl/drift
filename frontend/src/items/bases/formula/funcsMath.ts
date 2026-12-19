/**
 * @file funcsMath.ts
 * @description The math functions of the formula language, the twin of backend/internal/bases/formula/funcs_math.go: rounding (half away from zero, up, down, truncated), powers and logarithms, the aggregates sum, avg, min and max (over numbers and lists, with an optional lambda over a list; min and max also take dates), sumIf and countIf.
 * Used by: the function registry (funcs.ts).
 */
import type { Node } from './parse';
import { evalIn, numResult, type Ctx, type Fn } from './evaluate';
import { call, eager, firstErr, isLambda, itemsOf, lambdaOf, num1, optNum, type Lambda } from './funcsCore';
import { dateOf, isParsed } from './dates';
import { NULL, date, err, isEmptyV, isErr, num, toNum, truthy, type V } from './value';

/** The noise of a scaled number removed (1.21 * 10 is 12.100000000000001), so rounding up or down keeps whole numbers. */
function snap(x: number): number {
  const r = Math.round(x);
  return Math.abs(x - r) < 1e-9 * Math.max(1, Math.abs(x)) ? r : x;
}

/** Rounds the magnitude with f at the given digits and puts the sign back. */
function roundFn(name: string, f: (x: number) => number): Fn {
  return eager((a) => {
    if (a.length < 1 || a.length > 2) return err(`#ERROR: ${name} needs a number and optional digits`);
    const x = toNum(a[0] as V);
    const d = optNum(a, 1, 0);
    const e = firstErr(x.e, d.e);
    if (e) return e;
    const p = Math.pow(10, Math.trunc(d.v as number));
    const r = f(Math.abs(x.v as number) * p) / p;
    return numResult((x.v as number) < 0 || Object.is(x.v, -0) ? -r : r);
  });
}

/** Appends a value: the items of a list (recursively), nothing for an empty value. */
export function flatten(out: V[], v: V): V[] {
  if (v.k === 'list') {
    for (const item of v.l) flatten(out, item);
  } else if (!isEmptyV(v)) {
    out.push(v);
  }
  return out;
}

/** The values of an aggregate's arguments: lists add their items; sum(list, x => value) adds the lambda's results. */
function collect(ctx: Ctx, args: Node[]): V[] | V {
  const out: V[] = [];
  const lam = args[1];
  if (args.length === 2 && lam?.t === 'lambda') {
    if (lam.params.length !== 1) return err('#ERROR: the lambda of an aggregate takes one parameter');
    const items = itemsOf(ctx, args[0]);
    if (!Array.isArray(items)) return items;
    for (const item of items) {
      const r = call(ctx, lam, item);
      if (isErr(r)) return r;
      flatten(out, r);
    }
    return out;
  }
  for (const a of args) {
    const v = evalIn(a, ctx);
    if (isErr(v)) return v;
    flatten(out, v);
  }
  return out;
}

function numbers(vals: V[]): number[] | V {
  const ns: number[] = [];
  for (const v of vals) {
    const n = toNum(v);
    if (n.e) return n.e;
    ns.push(n.v);
  }
  return ns;
}

const total = (ns: number[]): number => ns.reduce((t, n) => t + n, 0);

function aggregate(f: (ns: number[]) => V): Fn {
  return (ctx, args) => {
    const vals = collect(ctx, args);
    if (!Array.isArray(vals)) return vals;
    const ns = numbers(vals);
    return Array.isArray(ns) ? f(ns) : ns;
  };
}

/** min (dir -1) and max (dir 1): over numbers, or over dates when every value is a date. */
function extreme(dir: number): Fn {
  return (ctx, args) => {
    const vals = collect(ctx, args);
    if (!Array.isArray(vals)) return vals;
    if (vals.length === 0) return NULL;
    const dates = vals.filter((v) => v.k === 'date').length;
    if (dates > 0) {
      if (dates < vals.length) return err('#VALUE: min and max compare dates with dates and numbers with numbers');
      let best: V = NULL;
      let bestMs = 0;
      for (const [i, v] of vals.entries()) {
        const t = dateOf(v);
        if (!isParsed(t)) return t;
        if (i === 0 || (dir < 0 && t.ms < bestMs) || (dir > 0 && t.ms > bestMs)) {
          best = date((v as { s: string }).s);
          bestMs = t.ms;
        }
      }
      return best;
    }
    const ns = numbers(vals);
    if (!Array.isArray(ns)) return ns;
    let m = ns[0] as number;
    for (const n of ns) m = dir < 0 ? Math.min(m, n) : Math.max(m, n);
    return num(m);
  };
}

/** sumIf (the items, or the value lambda's results, where the condition holds) and countIf. */
function conditional(summing: boolean): Fn {
  const name = summing ? 'sumIf' : 'countIf';
  return (ctx, args) => {
    if (args.length < 2 || args.length > 3 || (!summing && args.length === 3)) return err(`#ERROR: ${name} needs a list and a condition such as x => x > 1`);
    const cond = lambdaOf(args[1], 1, name);
    if (!isLambda(cond)) return cond;
    let value: Lambda | undefined;
    if (args.length === 3) {
      const l = lambdaOf(args[2], 1, name);
      if (!isLambda(l)) return l;
      value = l;
    }
    const items = itemsOf(ctx, args[0]);
    if (!Array.isArray(items)) return items;
    let t = 0;
    let count = 0;
    for (const item of items) {
      const c = call(ctx, cond, item);
      if (isErr(c)) return c;
      if (!truthy(c)) continue;
      count++;
      if (!summing) continue;
      const v = value ? call(ctx, value, item) : item;
      if (isErr(v)) return v;
      const ns = numbers(flatten([], v));
      if (!Array.isArray(ns)) return ns;
      t += total(ns);
    }
    return num(summing ? t : count);
  };
}

export const MATH_FUNCTIONS: Record<string, Fn> = {
  abs: num1((x) => num(Math.abs(x))),
  sign: num1((x) => num(x > 0 ? 1 : x < 0 ? -1 : 0)),
  floor: num1((x) => num(Math.floor(x))),
  ceil: num1((x) => num(Math.ceil(x))),
  sqrt: num1((x) => (x < 0 ? err('#NUM: the square root of a negative number') : num(Math.sqrt(x)))),
  exp: num1((x) => numResult(Math.exp(x))),
  round: roundFn('round', (x) => Math.floor(x + 0.5)),
  roundup: roundFn('roundUp', (x) => Math.ceil(snap(x))),
  rounddown: roundFn('roundDown', (x) => Math.floor(snap(x))),
  trunc: roundFn('trunc', (x) => Math.floor(snap(x))),
  pow: eager((a) => {
    if (a.length !== 2) return err('#ERROR: pow needs two numbers');
    const x = toNum(a[0] as V);
    const y = toNum(a[1] as V);
    return firstErr(x.e, y.e) ?? numResult(Math.pow(x.v as number, y.v as number));
  }),
  mod: eager((a) => {
    if (a.length !== 2) return err('#ERROR: mod needs two numbers');
    const x = toNum(a[0] as V);
    const y = toNum(a[1] as V);
    const e = firstErr(x.e, y.e);
    if (e) return e;
    return y.v === 0 ? err('#DIV/0') : num((x.v as number) % (y.v as number));
  }),
  log: eager((a) => {
    if (a.length < 1 || a.length > 2) return err('#ERROR: log needs a number and an optional base');
    const x = toNum(a[0] as V);
    const b = optNum(a, 1, 10);
    const e = firstErr(x.e, b.e);
    if (e) return e;
    const xv = x.v as number;
    const bv = b.v as number;
    if (xv <= 0 || bv <= 0 || bv === 1) return err('#NUM: log is not defined here');
    return numResult(Math.log(xv) / Math.log(bv));
  }),
  sum: aggregate((ns) => num(total(ns))),
  avg: aggregate((ns) => (ns.length === 0 ? NULL : num(total(ns) / ns.length))),
  min: extreme(-1),
  max: extreme(1),
  sumif: conditional(true),
  countif: conditional(false),
};
