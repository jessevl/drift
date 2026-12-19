/**
 * @file types.ts
 * @description Static result types, the twin of backend/internal/bases/formula/types.go: what kind of value a formula returns (number, text, boolean, date or list), read from the expression, the result rules of the generated function manifest and the types of the referenced fields. Stored on the field as `config.resultType`.
 * Used by: the result types of computed fields (resultTypes.ts), the formula editor's badge, the conformance tests.
 */
import { FORMULA_FUNCTIONS, type FormulaFunctionSpec } from '@/generated/formulaFunctions';
import type { Node } from './parse';
import type { V } from './value';

/** A result type; a list also says what its items are when that is known. */
export interface Type {
  kind: 'number' | 'text' | 'boolean' | 'date' | 'list' | 'row' | 'any' | 'empty';
  item?: string;
}

/** The result types a field stores. */
export type ResultType = 'number' | 'text' | 'boolean' | 'date' | 'list';

const T = (kind: Type['kind']): Type => ({ kind });
const listOf = (item: string): Type => ({ kind: 'list', item });

/** The type as a field stores it (anything unknown is text). */
export function stored(t: Type): ResultType {
  return t.kind === 'number' || t.kind === 'text' || t.kind === 'boolean' || t.kind === 'date' || t.kind === 'list' ? t.kind : 'text';
}

const SPECS = new Map<string, FormulaFunctionSpec>();
for (const s of FORMULA_FUNCTIONS) for (const name of [s.name, ...s.aliases]) SPECS.set(name.toLowerCase(), s);

interface Scope {
  name: string;
  t: Type;
  next: Scope | undefined;
}

function scoped(scope: Scope | undefined, name: string): Type | undefined {
  for (let s = scope; s; s = s.next) if (s.name === name) return s.t;
  return undefined;
}

type RefType = (name: string) => Type | undefined;

/** The result type of a formula. ref gives the type of a field reference (undefined for an unknown one). */
export function infer(n: Node, ref: RefType): Type {
  return inferIn(n, undefined, ref);
}

function inferIn(n: Node, scope: Scope | undefined, ref: RefType): Type {
  switch (n.t) {
    case 'num':
      return T('number');
    case 'str':
      return T('text');
    case 'bool':
      return T('boolean');
    case 'ref':
      return (n.bare ? scoped(scope, n.name) : undefined) ?? ref(n.name) ?? T('any');
    case 'unary':
      return T(n.op === '!' ? 'boolean' : 'number');
    case 'bin': {
      if (['&&', '||', '=', '==', '!=', '<', '<=', '>', '>='].includes(n.op)) return T('boolean');
      if (n.op === '&') return T('text');
      if (n.op === '+' || n.op === '-') {
        const l = inferIn(n.l, scope, ref);
        const r = inferIn(n.r, scope, ref);
        if (l.kind === 'date' && r.kind === 'date' && n.op === '-') return T('number');
        if ((l.kind === 'date' && r.kind !== 'date') || (r.kind === 'date' && l.kind !== 'date' && n.op === '+')) return T('date');
      }
      return T('number');
    }
    case 'member':
      return inferIn(n.x, scope, ref).kind === 'list' ? listOf('any') : T('any');
    case 'lambda':
      return T('any');
    case 'call':
      return inferCall(n, scope, ref);
  }
}

function itemOf(t: Type): Type {
  if (t.kind === 'list') return { kind: (t.item || 'any') as Type['kind'] };
  return t;
}

function inferCall(n: Extract<Node, { t: 'call' }>, scope: Scope | undefined, ref: RefType): Type {
  const spec = SPECS.get(n.name);
  if (!spec) return T('any');
  const arg = (i: number): Type => (i < n.args.length ? inferIn(n.args[i] as Node, scope, ref) : T('empty'));
  const rule = spec.result;
  const index = Number(rule.slice(-1));
  if (rule === 'list') return n.name === 'split' ? listOf('text') : listOf('any');
  if (rule === 'branches') return union(branchTypes(n, scope, ref));
  if (rule === 'minmax') return n.args.length > 0 && n.args.every((a) => { const t = inferIn(a, scope, ref); return t.kind === 'date' || (t.kind === 'list' && t.item === 'date'); }) ? T('date') : T('number');
  if (rule.startsWith('arg:')) return arg(index);
  if (rule.startsWith('item:')) return itemOf(arg(index));
  if (rule.startsWith('lambda:')) {
    const l = n.args[index];
    if (l?.t === 'lambda' && l.params.length === 1) return listOf(inferIn(l.body, { name: l.params[0] ?? '', t: itemOf(arg(0)), next: scope }, ref).kind);
    return listOf('any');
  }
  return T(rule as Type['kind']);
}

function branchTypes(n: Extract<Node, { t: 'call' }>, scope: Scope | undefined, ref: RefType): Type[] {
  const at = (i: number): Type => inferIn(n.args[i] as Node, scope, ref);
  const out: Type[] = [];
  const len = n.args.length;
  switch (n.name) {
    case 'if':
      for (let i = 1; i < len; i++) out.push(at(i));
      break;
    case 'ifs':
      for (let i = 1; i < len; i += 2) out.push(at(i));
      if (len % 2 === 1) out.push(at(len - 1));
      break;
    case 'switch':
      for (let i = 2; i < len; i += 2) out.push(at(i));
      if (len > 1 && len % 2 === 0) out.push(at(len - 1));
      break;
    case 'let': {
      let inner = scope;
      for (let i = 0; i + 1 < len; i += 2) {
        const name = n.args[i];
        if (name?.t === 'ref') inner = { name: name.name, t: inferIn(n.args[i + 1] as Node, inner, ref), next: inner };
      }
      if (len > 0) out.push(inferIn(n.args[len - 1] as Node, inner, ref));
      break;
    }
    default:
      for (let i = 0; i < len; i++) out.push(at(i));
  }
  return out;
}

function union(ts: Type[]): Type {
  let out: Type = T('empty');
  for (const t of ts) {
    if (t.kind === 'empty') continue;
    if (out.kind === 'empty') out = t;
    else if (out.kind !== t.kind) return T('any');
    else if ((out.item ?? '') !== (t.item ?? '')) out = { ...out, item: 'any' };
  }
  return out;
}

/** The type of a value (what a field holding it would infer as). */
export function typeOfValue(v: V): Type {
  switch (v.k) {
    case 'num':
      return T('number');
    case 'str':
      return T('text');
    case 'bool':
      return T('boolean');
    case 'date':
      return T('date');
    case 'row':
      return T('row');
    case 'null':
      return T('empty');
    case 'list': {
      let item = '';
      for (const x of v.l) {
        const k = typeOfValue(x).kind;
        item = item === '' ? k : item === k ? item : 'any';
      }
      return listOf(item);
    }
  }
  return T('any');
}
