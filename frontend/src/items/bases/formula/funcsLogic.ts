/**
 * @file funcsLogic.ts
 * @description The logic functions of the formula language, the twin of backend/internal/bases/formula/funcs_logic.go: if, ifs, switch, and and or (stopping at the first argument that decides, like && and ||), not, isEmpty, isError, ifError, coalesce, let and typeOf.
 * Used by: the function registry (funcs.ts).
 */
import type { Node } from './parse';
import { evalIn, withLocal, type Fn } from './evaluate';
import { one } from './funcsCore';
import { NULL, bool, equal, err, isEmptyV, isErr, str, truthy, type V } from './value';

/** and (stop on the first false argument) and or (stop on the first true one). */
function shortCircuit(stopOn: boolean): Fn {
  return (ctx, args) => {
    for (const a of args) {
      const v = evalIn(a, ctx);
      if (isErr(v)) return v;
      if (truthy(v) === stopOn) return bool(stopOn);
    }
    return bool(!stopOn);
  };
}

/** What typeOf reports. */
function kindName(v: V): string {
  switch (v.k) {
    case 'num':
      return 'number';
    case 'str':
      return v.s === '' ? 'empty' : 'text';
    case 'bool':
      return 'boolean';
    case 'date':
      return 'date';
    case 'list':
      return 'list';
    case 'row':
      return 'row';
    case 'err':
      return 'error';
  }
  return 'empty';
}

export const LOGIC_FUNCTIONS: Record<string, Fn> = {
  if: (ctx, args) => {
    if (args.length < 2 || args.length > 3) return err('#ERROR: if needs a condition and one or two results');
    const c = evalIn(args[0] as Node, ctx);
    if (isErr(c)) return c;
    if (truthy(c)) return evalIn(args[1] as Node, ctx);
    return args.length === 3 ? evalIn(args[2] as Node, ctx) : NULL;
  },
  ifs: (ctx, args) => {
    let i = 0;
    for (; i + 1 < args.length; i += 2) {
      const c = evalIn(args[i] as Node, ctx);
      if (isErr(c)) return c;
      if (truthy(c)) return evalIn(args[i + 1] as Node, ctx);
    }
    return i < args.length ? evalIn(args[i] as Node, ctx) : NULL;
  },
  switch: (ctx, args) => {
    if (args.length < 2) return err('#ERROR: switch needs a value and at least one case');
    const x = evalIn(args[0] as Node, ctx);
    if (isErr(x)) return x;
    let i = 1;
    for (; i + 1 < args.length; i += 2) {
      const c = evalIn(args[i] as Node, ctx);
      if (isErr(c)) return c;
      if (equal(x, c)) return evalIn(args[i + 1] as Node, ctx);
    }
    return i < args.length ? evalIn(args[i] as Node, ctx) : NULL;
  },
  and: shortCircuit(false),
  or: shortCircuit(true),
  not: one((v) => bool(!truthy(v))),
  isempty: one((v) => bool(isEmptyV(v))),
  iserror: (ctx, args) => (args.length === 1 ? bool(isErr(evalIn(args[0] as Node, ctx))) : err('#ERROR: isError takes one argument')),
  iferror: (ctx, args) => {
    if (args.length !== 2) return err('#ERROR: ifError needs a value and a fallback');
    const v = evalIn(args[0] as Node, ctx);
    return isErr(v) ? evalIn(args[1] as Node, ctx) : v;
  },
  coalesce: (ctx, args) => {
    for (const a of args) {
      const v = evalIn(a, ctx);
      if (isErr(v)) return v;
      if (!isEmptyV(v)) return v;
    }
    return NULL;
  },
  let: (ctx, args) => {
    if (args.length < 3 || args.length % 2 === 0) return err('#ERROR: let needs names with values and a result, as in let(x, 5, x * 2)');
    let inner = ctx;
    for (let i = 0; i + 1 < args.length; i += 2) {
      const name = args[i];
      if (name?.t !== 'ref' || !name.bare) return err('#ERROR: let names a value with a plain word, as in let(x, 5, x * 2)');
      inner = withLocal(inner, name.name, evalIn(args[i + 1] as Node, inner));
    }
    return evalIn(args[args.length - 1] as Node, inner);
  },
  typeof: (ctx, args) => (args.length === 1 ? str(kindName(evalIn(args[0] as Node, ctx))) : err('#ERROR: typeOf takes one argument')),
};
