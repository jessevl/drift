/**
 * @file related.ts
 * @description Lookups and rollups computed on the device, the twin of backend/internal/bases/calcrollup.go: the values of a field across the related rows (with a rollup's `where` condition), and their aggregate, converted the way the formula functions convert (sum reads numeric text as sum() does, earliest and latest read dates as min() and max() do). Used while a base and the base it links to are fully on this device, so a lookup shows the new value at once and offline; the server's value replaces it when it arrives.
 * Used by: the shown value of computed cells (features/bases/shownValue.ts), the rollup conformance tests.
 */
import { cellToValue, envFor, refTarget, relatedBaseOf, type RelatedContext } from './cells';
import { evalNode, parseCached } from './evaluate';
import { parseDate } from './dates';
import { NULL, date, err, isEmptyV, isErr, list, num, str, toNum, toStr, truthy, valueKey, type V } from './value';
import type { BaseDoc, BaseRow, FieldDef } from '../types';

/** A rollup of the related values; `rows` is the number of live related rows (what "count" reports). */
export function rollup(agg: string, values: V[], rows: number): V {
  const filled = values.filter((v) => !isEmptyV(v));
  switch (agg) {
    case '':
    case 'count':
      return num(rows);
    case 'countValues':
      return num(filled.length);
    case 'countUnique':
      return num(new Set(filled.map(valueKey)).size);
    case 'sum':
    case 'average':
    case 'min':
    case 'max':
    case 'range':
    case 'median': {
      const nums: number[] = [];
      for (const v of filled) {
        const n = toNum(v);
        if (n.e) return n.e;
        nums.push(n.v);
      }
      return numericRollup(agg, nums);
    }
    case 'percentChecked':
      return values.length === 0 ? NULL : num((100 * values.filter((v) => v.k === 'bool' && v.b).length) / values.length);
    case 'percentEmpty':
      return values.length === 0 ? NULL : num((100 * (values.length - filled.length)) / values.length);
    case 'earliest':
    case 'latest': {
      let best: V = NULL;
      let bestMs = 0;
      let found = false;
      for (const v of filled) {
        if (v.k !== 'date' && v.k !== 'str') continue;
        const t = parseDate(v.s);
        if (!t) continue; // a value that is not a date has no place in time
        if (!found || (agg === 'earliest' && t.ms < bestMs) || (agg === 'latest' && t.ms > bestMs)) {
          best = date(v.s);
          bestMs = t.ms;
          found = true;
        }
      }
      return best;
    }
    case 'join':
      return str(filled.map((v) => toStr(v).v ?? '').join(', '));
  }
  return err(`#REF: unknown rollup ${agg}`);
}

function numericRollup(agg: string, nums: number[]): V {
  if (agg === 'sum') return num(nums.reduce((t, n) => t + n, 0));
  if (nums.length === 0) return NULL;
  if (agg === 'average') return num(nums.reduce((t, n) => t + n, 0) / nums.length);
  if (agg === 'median') {
    const s = [...nums].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return num(s.length % 2 === 1 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2);
  }
  let lo = nums[0] as number;
  let hi = lo;
  for (const n of nums) {
    lo = Math.min(lo, n);
    hi = Math.max(hi, n);
  }
  return num(agg === 'min' ? lo : agg === 'max' ? hi : hi - lo);
}

/**
 * A lookup or rollup of a row computed here, or undefined when the related rows are not all on this device (then the
 * server's value is shown).
 */
export function evaluateRelatedField(doc: BaseDoc, field: FieldDef, row: BaseRow, ctx: RelatedContext, now = Date.now()): V | undefined {
  const relId = typeof field.config.relation === 'string' ? field.config.relation : '';
  const rel = doc.fields[relId];
  if (!rel || rel.deleted || rel.type !== 'relation') return err('#REF: the relation field is missing');
  const targetId = relatedBaseOf(rel, row.base);
  const target = targetId === row.base ? doc : ctx.docOf(targetId);
  const rows = ctx.rowsOf(targetId);
  if (!target || !rows) return undefined;
  const relValue = cellToValue(rel, row);
  const ids = relValue.k === 'list' ? relValue.l.map((v) => (v.k === 'row' || v.k === 'str' ? v.s : '')) : [];
  const agg = typeof field.config.agg === 'string' ? field.config.agg : '';
  const tf = target.fields[typeof field.config.field === 'string' ? field.config.field : ''];
  const hasField = tf !== undefined && !tf.deleted;
  if (!hasField && !(field.type === 'rollup' && (agg === 'count' || agg === ''))) return err('#REF: the related field is missing');
  const whereText = field.type === 'rollup' && typeof field.config.where === 'string' ? field.config.where.trim() : '';
  const where = whereText === '' ? null : parseCached(whereText);
  const values: V[] = [];
  let live = 0;
  for (const id of ids) {
    const tr = rows.get(id);
    if (!tr || tr.deleted !== '') continue;
    if (where) {
      if (where instanceof Error) return err(`#SYNTAX: ${where.message}`);
      const hold = evalNode(where, envFor(target, tr, now, undefined, ctx));
      if (isErr(hold)) return hold;
      if (!truthy(hold)) continue;
    }
    live++;
    if (!hasField || !tf) continue;
    const v = cellToValue(refTarget(target, tf.id) ?? tf, tr);
    if (v.k === 'list') values.push(...v.l);
    else values.push(v);
  }
  return field.type === 'lookup' ? list(values) : rollup(agg, values, live);
}
