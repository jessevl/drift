/**
 * @file funcsList.ts
 * @description The list functions of the formula language, the twin of backend/internal/bases/formula/funcs_list.go: map, filter, reduce, some and every with lambdas, first, last, at, indexOf and slice by position (0-based), sort and sortBy (ascending or "desc", stable), unique (by value key, one pass) and flat.
 * Used by: the function registry (funcs.ts).
 */
import type { Node } from './parse';
import { evalIn, type Fn } from './evaluate';
import { call, clampInt, eager, firstErr, isLambda, itemsOf, lambdaOf, one, optNum } from './funcsCore';
import { NULL, bool, compare, equal, err, isEmptyV, isErr, list, num, str, toNum, toStr, trimText, truthy, valueKey, type V } from './value';

/** map, filter, some and every. */
function listLambda(name: 'map' | 'filter' | 'some' | 'every'): Fn {
  return (ctx, args) => {
    if (args.length !== 2) return err(`#ERROR: ${name} needs a list and a lambda such as x => x * 2`);
    const l = lambdaOf(args[1], 1, name);
    if (!isLambda(l)) return l;
    const items = itemsOf(ctx, args[0]);
    if (!Array.isArray(items)) return items;
    const out: V[] = [];
    for (const item of items) {
      const r = call(ctx, l, item);
      if (isErr(r)) return r;
      if (name === 'map') out.push(r);
      else if (name === 'filter' && truthy(r)) out.push(item);
      else if (name === 'some' && truthy(r)) return bool(true);
      else if (name === 'every' && !truthy(r)) return bool(false);
    }
    if (name === 'some') return bool(false);
    if (name === 'every') return bool(true);
    return list(out);
  };
}

/** An optional "asc" or "desc"; true for descending. */
function direction(v: V | undefined): boolean | V {
  if (v === undefined || isEmptyV(v)) return false;
  const s = toStr(v);
  if (s.e) return s.e;
  const d = trimText(s.v).toLowerCase();
  if (d === 'asc' || d === 'ascending') return false;
  if (d === 'desc' || d === 'descending') return true;
  return err('#VALUE: the direction is "asc" or "desc"');
}

/** Items ordered by their keys; stable, so equal keys keep their order in both directions. */
function sortValues(items: V[], keys: V[], desc: boolean): V {
  let bad: V | undefined;
  const idx = items.map((_, i) => i);
  idx.sort((i, j) => {
    const c = desc ? compare(keys[j] as V, keys[i] as V) : compare(keys[i] as V, keys[j] as V);
    if (c.e) {
      bad = c.e;
      return 0;
    }
    return c.v;
  });
  return bad ?? list(idx.map((i) => items[i] as V));
}

/** start and end (negative counts from the end, as in JavaScript) as bounds within n. */
function sliceBounds(n: number, start: number, end: number): [number, number] {
  const clamp = (x: number): number => {
    if (x === Infinity) return n;
    let i = clampInt(x);
    if (i < 0) i += n;
    return Math.max(0, Math.min(n, i));
  };
  const from = clamp(start);
  return [from, Math.max(from, clamp(end))];
}

export const LIST_FUNCTIONS: Record<string, Fn> = {
  map: listLambda('map'),
  filter: listLambda('filter'),
  some: listLambda('some'),
  every: listLambda('every'),
  reduce: (ctx, args) => {
    if (args.length !== 3) return err('#ERROR: reduce needs a list, a lambda such as (total, x) => total + x and a start value');
    const l = lambdaOf(args[1], 2, 'reduce');
    if (!isLambda(l)) return l;
    const items = itemsOf(ctx, args[0]);
    if (!Array.isArray(items)) return items;
    let acc = evalIn(args[2] as Node, ctx);
    if (isErr(acc)) return acc;
    for (const item of items) {
      acc = call(ctx, l, acc, item);
      if (isErr(acc)) return acc;
    }
    return acc;
  },
  first: one((v) => (v.k === 'list' && v.l.length > 0 ? (v.l[0] as V) : NULL)),
  last: one((v) => (v.k === 'list' && v.l.length > 0 ? (v.l[v.l.length - 1] as V) : NULL)),
  at: eager((a) => {
    if (a.length !== 2) return err('#ERROR: at needs a list and a position');
    const i = toNum(a[1] as V);
    if (i.e) return i.e;
    const l = a[0] as V;
    if (l.k !== 'list' || i.v < 0 || clampInt(i.v) >= l.l.length) return NULL;
    return l.l[clampInt(i.v)] as V;
  }),
  indexof: eager((a) => {
    if (a.length !== 2) return err('#ERROR: indexOf needs a list (or text) and a value');
    const first = a[0] as V;
    if (first.k === 'list') return num(first.l.findIndex((item) => equal(item, a[1] as V)));
    const s = toStr(first);
    const sub = toStr(a[1] as V);
    const e = firstErr(s.e, sub.e);
    if (e) return e;
    const idx = (s.v as string).indexOf(sub.v as string);
    return num(idx < 0 ? -1 : Array.from((s.v as string).slice(0, idx)).length);
  }),
  slice: eager((a) => {
    if (a.length < 2 || a.length > 3) return err('#ERROR: slice needs a list (or text), a start and an optional end');
    const start = toNum(a[1] as V);
    const end = optNum(a, 2, Infinity);
    const e = firstErr(start.e, end.e);
    if (e) return e;
    const first = a[0] as V;
    if (first.k === 'list') {
      const [from, to] = sliceBounds(first.l.length, start.v as number, end.v as number);
      return list(first.l.slice(from, to));
    }
    const s = toStr(first);
    if (s.e) return s.e;
    const r = Array.from(s.v);
    const [from, to] = sliceBounds(r.length, start.v as number, end.v as number);
    return str(r.slice(from, to).join(''));
  }),
  sort: eager((a) => {
    if (a.length < 1 || a.length > 2) return err('#ERROR: sort needs a list and an optional direction');
    const desc = direction(a[1]);
    if (typeof desc !== 'boolean') return desc;
    const l = a[0] as V;
    return l.k === 'list' ? sortValues(l.l, l.l, desc) : l;
  }),
  sortby: (ctx, args) => {
    if (args.length < 2 || args.length > 3) return err('#ERROR: sortBy needs a list, a lambda such as x => x.Name and an optional direction');
    const l = lambdaOf(args[1], 1, 'sortBy');
    if (!isLambda(l)) return l;
    const items = itemsOf(ctx, args[0]);
    if (!Array.isArray(items)) return items;
    let dir: V | undefined;
    if (args.length === 3) {
      dir = evalIn(args[2] as Node, ctx);
      if (isErr(dir)) return dir;
    }
    const desc = direction(dir);
    if (typeof desc !== 'boolean') return desc;
    const keys: V[] = [];
    for (const item of items) {
      const k = call(ctx, l, item);
      if (isErr(k)) return k;
      keys.push(k);
    }
    return sortValues(items, keys, desc);
  },
  unique: one((v) => {
    if (v.k !== 'list') return v;
    const seen = new Set<string>();
    const out: V[] = [];
    for (const item of v.l) {
      const k = valueKey(item);
      if (!seen.has(k)) {
        seen.add(k);
        out.push(item);
      }
    }
    return list(out);
  }),
  flat: one((v) => (v.k === 'list' ? list(v.l.flatMap((item) => (item.k === 'list' ? item.l : [item]))) : v)),
};
