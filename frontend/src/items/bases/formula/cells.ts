/**
 * @file cells.ts
 * @description Turns a stored cell into a formula value (a select reads as its option name, a relation as its related rows, a date as a date, a computed date result as a date) and evaluates a formula field on a row: the twin of backend/internal/bases/calcvalue.go and calcprog.go. Also resolves field references between names and ids, so a rename never breaks a formula (bare field names are stored as `{id}` too), and finds circles among computed fields.
 * Used by: the shown value of computed cells, the formula editor and its preview, field deletion, offline lookups and rollups (related.ts).
 *
 * The server computes and stores every computed value; this module shows the same value at once for a row whose edit
 * has not made the round trip yet, and powers the editor's live preview. shared/formula-cell-vectors.json keeps the cell
 * conversion equal to the server's.
 */
import { NULL, bool, date, fromJson, fromJsonAs, list, num, row as rowV, str, type V } from './value';
import { bareRefs, parse, refsOf, tokenizeLoose } from './parse';
import { evalNode, parseCached, type Env, type RowValue } from './evaluate';
import type { BaseDoc, BaseRow, FieldDef } from '../types';

/** The live field a reference names: by id, then by name (ignoring case). */
export function refTarget(doc: BaseDoc, ref: string): FieldDef | undefined {
  const byId = doc.fields[ref];
  if (byId && !byId.deleted) return byId;
  const lower = ref.trim().toLowerCase();
  return Object.values(doc.fields).find((f) => !f.deleted && f.name.toLowerCase() === lower);
}

const isoOf = (stored: string): string => (stored.length >= 16 ? stored.slice(0, 16).replace(' ', 'T') : stored);

function optionName(f: FieldDef, id: unknown): string {
  return (f.config.options ?? []).find((o) => o.id === id)?.name ?? '';
}

const isReverse = (f: FieldDef): boolean => f.type === 'relation' && typeof f.config.reverseOf === 'string' && f.config.reverseOf !== '';

/** The base a relation's rows live in (the row's own base when the target is empty). */
export function relatedBaseOf(f: FieldDef, self: string): string {
  return typeof f.config.target === 'string' && f.config.target !== '' ? f.config.target : self;
}

function stringList(raw: unknown): string[] | null {
  return Array.isArray(raw) && raw.every((x) => typeof x === 'string') ? (raw as string[]) : null;
}

/** The formula value of a cell. `derived` holds values computed for this row a moment ago. */
export function cellToValue(f: FieldDef, row: BaseRow, derived?: ReadonlyMap<string, V>): V {
  const d = derived?.get(f.id);
  if (d) return d;
  switch (f.type) {
    case 'createdTime':
      return date(isoOf(row.created));
    case 'lastEditedTime':
      return date(isoOf(row.updated));
    case 'createdBy':
      return str(row.createdBy);
    case 'lastEditedBy':
      return str(row.updatedBy);
    case 'autoNumber':
      return num(row.seq);
    case 'formula':
    case 'lookup':
    case 'rollup':
      return fromJsonAs(row.calc[f.id], typeof f.config.resultType === 'string' ? f.config.resultType : undefined);
  }
  if (isReverse(f)) {
    const ids = stringList(row.calc[f.id]);
    return ids ? list(ids.map((id) => rowV(relatedBaseOf(f, row.base), id))) : fromJson(row.calc[f.id]);
  }
  const raw = row.data[f.id];
  if (raw === null || raw === undefined) return NULL;
  switch (f.type) {
    case 'number':
    case 'rating':
    case 'progress':
      return typeof raw === 'number' ? num(raw) : NULL;
    case 'checkbox':
      return typeof raw === 'boolean' ? bool(raw) : NULL;
    case 'select':
    case 'status':
      return typeof raw === 'string' ? str(optionName(f, raw)) : NULL;
    case 'multiSelect': {
      const ids = stringList(raw);
      return ids ? list(ids.map((id) => str(optionName(f, id)))) : NULL;
    }
    case 'date': {
      if (typeof raw === 'string') return date(raw);
      const r = raw as { start?: unknown; end?: unknown };
      return typeof r.start === 'string' && r.start !== '' ? date(r.start, typeof r.end === 'string' ? r.end : undefined) : NULL;
    }
    case 'attachment':
      return Array.isArray(raw) ? list(raw.map((a) => str(typeof (a as { name?: unknown }).name === 'string' ? (a as { name: string }).name : ''))) : NULL;
    case 'relation': {
      const ids = stringList(raw);
      return ids ? list(ids.map((id) => rowV(relatedBaseOf(f, row.base), id))) : NULL;
    }
    case 'item': {
      const ids = stringList(raw);
      return ids ? list(ids.map(str)) : NULL;
    }
    case 'member': {
      if (typeof raw === 'string') return str(raw);
      const ids = stringList(raw);
      return ids ? list(ids.map(str)) : NULL;
    }
    default:
      return typeof raw === 'string' ? str(raw) : NULL;
  }
}

/** What a formula can reach beyond its own row on this device: the documents and rows of related bases that are fully here. */
export interface RelatedContext {
  docOf: (baseId: string) => BaseDoc | undefined;
  /** Every row of a base that is fully on this device, or undefined. */
  rowsOf: (baseId: string) => ReadonlyMap<string, BaseRow> | undefined;
  /** The base's time zone (doc.timeZone), the day today() returns. */
  zone?: string;
}

/** A field of a related row, for `o.Amount` (undefined when the related base or row is not on this device). */
export function memberOf(ctx: RelatedContext | undefined, r: RowValue, name: string): V | undefined {
  const doc = ctx?.docOf(r.base);
  const f = doc ? refTarget(doc, name) : undefined;
  if (!doc || !f) return undefined;
  const target = ctx?.rowsOf(r.base);
  if (!target) return { k: 'err', e: '#REF: the related rows are not on this device' };
  const tr = target.get(r.s);
  return tr && tr.deleted === '' ? cellToValue(f, tr) : NULL;
}

/** The environment a formula field of `doc` is evaluated in for one row. */
export function envFor(doc: BaseDoc, row: BaseRow, now: number, derived?: ReadonlyMap<string, V>, related?: RelatedContext): Env {
  return {
    now,
    zone: related?.zone ?? (typeof doc.timeZone === 'string' ? doc.timeZone : undefined),
    ref: (name) => {
      const f = refTarget(doc, name);
      return f ? cellToValue(f, row, derived) : undefined;
    },
    member: (r, name) => memberOf(related, r, name),
  };
}

/** The value of a formula field on a row, evaluated here. Empty for a field with no expression. */
export function evaluateFormulaField(doc: BaseDoc, field: FieldDef, row: BaseRow, now = Date.now(), related?: RelatedContext): V {
  const expression = typeof field.config.expression === 'string' ? field.config.expression : '';
  if (expression.trim() === '') return NULL;
  const node = parseCached(expression);
  if (node instanceof Error) return { k: 'err', e: `#SYNTAX: ${node.message}` };
  return evalNode(node, envFor(doc, row, now, undefined, related));
}

/** Replaces character spans (code point offsets) of a text. */
function splice(src: string, edits: { start: number; end: number; text: string }[]): string {
  const chars = Array.from(src);
  for (const e of [...edits].sort((a, b) => b.start - a.start)) chars.splice(e.start, e.end - e.start, e.text);
  return chars.join('');
}

/**
 * The `{...}` references of an expression with their spans, from the tokens (so braces inside a text are left alone).
 * Only closed ones: the loose tokenizer reads a `{Tax` still being typed as a reference too, and rewriting it would close it
 * in the stored form, so a formula the editor shows as broken would save.
 */
function braceRefs(expression: string): { name: string; start: number; end: number }[] {
  const chars = Array.from(expression);
  return tokenizeLoose(expression).flatMap((t) => (t.kind === 'ref' && chars[t.end - 1] === '}' ? [{ name: t.text, start: t.start, end: t.end }] : []));
}

/** The expression with field ids replaced by names (what the editor shows). Unknown references stay as they are. */
export function expressionToNames(doc: BaseDoc, expression: string): string {
  return splice(
    expression,
    braceRefs(expression).flatMap((r) => {
      const f = refTarget(doc, r.name);
      return f ? [{ ...r, text: `{${f.name}}` }] : [];
    }),
  );
}

/** The expression with field names replaced by ids, so a rename never breaks it (what is stored). Bare field names (`Price * 2`) become `{id}` too. */
export function expressionToIds(doc: BaseDoc, expression: string): string {
  const edits = braceRefs(expression).flatMap((r) => {
    const f = refTarget(doc, r.name);
    return f ? [{ ...r, text: `{${f.id}}` }] : [];
  });
  let bare: { name: string; start: number; end: number }[] = [];
  try {
    bare = bareRefs(parse(expression));
  } catch {
    // A formula that does not parse yet keeps its bare words.
  }
  for (const r of bare) {
    const f = refTarget(doc, r.name);
    if (f) edits.push({ ...r, text: `{${f.id}}` });
  }
  return splice(expression, edits);
}

/** The fields a computed field reads in the same base (formula references; a lookup or rollup reads its relation). */
export function fieldDependencies(doc: BaseDoc, field: FieldDef, baseId: string): string[] {
  if (field.type === 'formula') {
    const expression = typeof field.config.expression === 'string' ? field.config.expression : '';
    const node = parseCached(expression);
    if (node instanceof Error) return [];
    return refsOf(node).flatMap((r) => {
      const f = refTarget(doc, r);
      return f ? [f.id] : [];
    });
  }
  if (field.type === 'lookup' || field.type === 'rollup') {
    const relation = typeof field.config.relation === 'string' ? field.config.relation : '';
    const out = [relation];
    const rel = doc.fields[relation];
    if (rel && rel.config.target === baseId && typeof field.config.field === 'string') out.push(field.config.field);
    return out;
  }
  return [];
}

const isComputed = (f: FieldDef): boolean => f.type === 'formula' || f.type === 'lookup' || f.type === 'rollup' || (f.type === 'relation' && typeof f.config.reverseOf === 'string' && f.config.reverseOf !== '');

/** A circle among the computed fields ("A -> B -> A"), or '' when there is none. The server rejects the same schemas. */
export function findCycle(doc: BaseDoc, baseId: string): string {
  const fields = Object.values(doc.fields).filter((f) => !f.deleted && isComputed(f));
  const deps = new Map(fields.map((f) => [f.id, fieldDependencies(doc, f, baseId)]));
  const state = new Map<string, number>();
  const path: string[] = [];
  const visit = (id: string): string => {
    state.set(id, 1);
    path.push(id);
    for (const dep of deps.get(id) ?? []) {
      if (!deps.has(dep)) continue;
      if (state.get(dep) === 1) {
        const from = path.indexOf(dep);
        return [...path.slice(from), dep].map((p) => doc.fields[p]?.name ?? p).join(' -> ');
      }
      if (!state.has(dep)) {
        const found = visit(dep);
        if (found) return found;
      }
    }
    path.pop();
    state.set(id, 2);
    return '';
  };
  for (const id of [...deps.keys()].sort()) {
    if (!state.has(id)) {
      const found = visit(id);
      if (found) return found;
    }
  }
  return '';
}

/** Why a stored formula expression (field ids) cannot be saved on this field, or '' when it can. */
export function expressionProblem(doc: BaseDoc, baseId: string, field: FieldDef | null, expression: string): string {
  if (expression.trim() === '') return 'The formula is empty';
  let node;
  try {
    node = parse(expression);
  } catch (e) {
    return e instanceof Error ? e.message : 'Not a valid formula';
  }
  const unknown = refsOf(node).filter((r) => !refTarget(doc, r));
  if (unknown.length > 0) return `Unknown field: ${unknown.join(', ')}`;
  const id = field?.id ?? '__new';
  const candidate: FieldDef = { id, name: field?.name ?? 'This field', type: 'formula', config: { expression } };
  const cycle = findCycle({ ...doc, fields: { ...doc.fields, [id]: candidate } }, baseId);
  return cycle ? `These fields depend on each other in a circle: ${cycle}` : '';
}
