/**
 * @file funcsCore.ts
 * @description The helpers the formula functions share (eager argument evaluation, argument conversions, lambdas, list arguments), the TypeScript side of backend/internal/bases/formula/funcs.go. Kept apart from the registry (funcs.ts) so the function families can import them while the registry imports the families.
 * Used by: funcsText.ts, funcsMath.ts, funcsLogic.ts, funcsDate.ts, funcsList.ts.
 */
import type { Node } from './parse';
import { evalIn, withLocal, type Ctx, type Fn } from './evaluate';
import { err, isEmptyV, isErr, toNum, toStr, type Conv, type V } from './value';

export const MAX_ITEMS = 1_000_000;

export function firstErr(...vs: (V | undefined)[]): V | undefined {
  return vs.find((v) => v !== undefined && isErr(v));
}

export function eager(f: (a: V[]) => V): Fn {
  return (ctx, args) => {
    const vals: V[] = [];
    for (const a of args) {
      const v = evalIn(a, ctx);
      if (isErr(v)) return v;
      vals.push(v);
    }
    return f(vals);
  };
}

export const one = (f: (v: V) => V): Fn => eager((a) => (a.length === 1 ? f(a[0] as V) : err('#ERROR: this function takes one argument')));

export function text1(f: (s: string) => V): Fn {
  return one((v) => {
    const s = toStr(v);
    return s.e ?? f(s.v);
  });
}

export function num1(f: (x: number) => V): Fn {
  return one((v) => {
    const n = toNum(v);
    return n.e ?? f(n.v);
  });
}

/** An optional number argument at i, or def. */
export function optNum(a: V[], i: number, def: number): Conv<number> {
  return i < a.length ? toNum(a[i] as V) : { v: def };
}

export type Lambda = Extract<Node, { t: 'lambda' }>;

/** The argument as a lambda with the given number of parameters, or an error value. */
export function lambdaOf(n: Node | undefined, params: number, name: string): Lambda | V {
  if (!n || n.t !== 'lambda') return err(`#ERROR: ${name} needs a lambda such as x => x * 2`);
  if (n.params.length !== params) {
    return err(params === 2 ? `#ERROR: ${name} needs a lambda with two parameters, such as (total, x) => total + x` : `#ERROR: ${name} needs a lambda with one parameter, such as x => x * 2`);
  }
  return n;
}

export const isLambda = (x: Lambda | V): x is Lambda => 't' in x;

/** Runs a lambda with its parameters bound to the values. */
export function call(ctx: Ctx, l: Lambda, ...vals: V[]): V {
  let inner = ctx;
  l.params.forEach((p, i) => {
    inner = withLocal(inner, p, vals[i] as V);
  });
  return evalIn(l.body, inner);
}

/** A list argument: a list, an empty value as no items, anything else as a list of one. */
export function itemsOf(ctx: Ctx, n: Node | undefined): V[] | V {
  if (!n) return [];
  const v = evalIn(n, ctx);
  if (isErr(v)) return v;
  if (v.k === 'list') return v.l.length > MAX_ITEMS ? err('#ERROR: the list is too long') : v.l;
  return isEmptyV(v) ? [] : [v];
}

/** Go's int() of a formula number, clamped so a huge count cannot overflow (the bound is far above any length). */
export function clampInt(f: number): number {
  const limit = 2 ** 30;
  if (Number.isNaN(f)) return 0;
  return Math.max(-limit, Math.min(limit, Math.trunc(f)));
}
