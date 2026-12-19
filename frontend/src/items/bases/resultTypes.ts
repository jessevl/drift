/**
 * @file resultTypes.ts
 * @description The result types of computed fields on the client, the twin of backend/internal/bases/calctypes.go: what a formula, lookup or rollup holds (number, text, boolean, date or list), read from `config.resultType` when the server stored it and inferred the same way otherwise, and whether a formula reads the clock. Filters, sorts, groups, footers and display use it to treat a computed field like a typed one.
 * Used by: filterOps, the view evaluator, format, the field config panel, the formula editor, docOps (saving a formula).
 */
import { parseCached } from './formula/evaluate';
import { refsOf, usesNow } from './formula/parse';
import { infer, stored, type ResultType, type Type } from './formula/types';
import type { BaseDoc, FieldDef } from './types';

const COMPUTED = new Set(['formula', 'lookup', 'rollup']);

/** Whether a field's value is computed from an expression or related rows (and so has a result type). */
export const hasResultType = (f: FieldDef): boolean => COMPUTED.has(f.type);

function refField(doc: BaseDoc, ref: string): FieldDef | undefined {
  const byId = doc.fields[ref];
  if (byId && !byId.deleted) return byId;
  const lower = ref.trim().toLowerCase();
  return Object.values(doc.fields).find((f) => !f.deleted && f.name.toLowerCase() === lower);
}

/** The formula type of a field's values. other gives the document of a related base, when the client has it. */
export function valueType(doc: BaseDoc, f: FieldDef, other?: (baseId: string) => BaseDoc | undefined, seen: Set<string> = new Set()): Type {
  switch (f.type) {
    case 'number':
    case 'rating':
    case 'progress':
    case 'autoNumber':
      return { kind: 'number' };
    case 'checkbox':
      return { kind: 'boolean' };
    case 'date':
    case 'createdTime':
    case 'lastEditedTime':
      return { kind: 'date' };
    case 'multiSelect':
    case 'attachment':
    case 'item':
      return { kind: 'list', item: 'text' };
    case 'relation':
      return { kind: 'list', item: 'row' };
    case 'member':
      return f.config.multiple === true ? { kind: 'list', item: 'text' } : { kind: 'text' };
    case 'formula': {
      const expression = typeof f.config.expression === 'string' ? f.config.expression : '';
      const node = expression.trim() === '' ? null : parseCached(expression);
      if (!node || node instanceof Error || seen.has(f.id)) return { kind: 'any' };
      const inner = new Set(seen).add(f.id);
      return infer(node, (ref) => {
        const target = refField(doc, ref);
        return target ? valueType(doc, target, other, inner) : undefined;
      });
    }
    case 'lookup': {
      const rel = doc.fields[typeof f.config.relation === 'string' ? f.config.relation : ''];
      const target = typeof rel?.config.target === 'string' && rel.config.target !== '' ? other?.(rel.config.target) : doc;
      const tf = target?.fields[typeof f.config.field === 'string' ? f.config.field : ''];
      if (!target || !tf || tf.deleted || seen.has(f.id)) return { kind: 'list', item: 'any' };
      const t = valueType(target, tf, other, new Set(seen).add(f.id));
      return { kind: 'list', item: t.kind === 'list' ? (t.item ?? 'any') : t.kind };
    }
    case 'rollup':
      return f.config.agg === 'earliest' || f.config.agg === 'latest' ? { kind: 'date' } : f.config.agg === 'join' ? { kind: 'text' } : { kind: 'number' };
  }
  return { kind: 'text' };
}

/** The result type of a computed field: the one the server stored, or inferred here. Undefined for other fields. */
export function resultTypeOf(doc: BaseDoc, f: FieldDef): ResultType | undefined {
  if (!hasResultType(f)) return undefined;
  const rt = f.config.resultType;
  if (rt === 'number' || rt === 'text' || rt === 'boolean' || rt === 'date' || rt === 'list') return rt;
  return stored(valueType(doc, f));
}

/** Whether a formula reads now() or today(), directly or through another formula. */
export function isVolatile(doc: BaseDoc, f: FieldDef, seen: Set<string> = new Set()): boolean {
  if (f.type !== 'formula' || seen.has(f.id)) return false;
  const node = parseCached(typeof f.config.expression === 'string' ? f.config.expression : '');
  if (node instanceof Error) return false;
  seen.add(f.id);
  return usesNow(node) || refsOf(node).some((r) => {
    const target = refField(doc, r);
    return target ? isVolatile(doc, target, seen) : false;
  });
}

/** The document with `resultType` and `volatile` written on every computed field, as the server stores them. */
export function withResultTypes(doc: BaseDoc): BaseDoc {
  let fields = doc.fields;
  for (const f of Object.values(doc.fields)) {
    if (f.deleted || !hasResultType(f)) continue;
    const resultType = stored(valueType(doc, { ...f, config: { ...f.config, resultType: undefined } }));
    const volatile = isVolatile(doc, f);
    if (f.config.resultType === resultType && (f.config.volatile === true) === volatile) continue;
    const config = { ...f.config, resultType };
    if (volatile) config.volatile = true;
    else delete config.volatile;
    fields = { ...fields, [f.id]: { ...f, config } };
  }
  return fields === doc.fields ? doc : { ...doc, fields };
}
