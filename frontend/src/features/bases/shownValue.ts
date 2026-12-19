/**
 * @file shownValue.ts
 * @description The value a view shows for a cell. Stored and server-computed cells come from the row as they are. A formula on a row with changes the server has not confirmed (or one the server has not computed) is evaluated here, and so are lookups and rollups of such a row when the base it links to is fully on this device, so an edit shows its effect at once and offline. The server's value replaces it as soon as it arrives. A local result is cached per row object and expression, so a formula whose result is empty is not evaluated again on every render.
 * Used by: the grid, the cards, the expand panel, the formula bar.
 */
import { cellOf } from '@/items/bases/evaluate';
import { evaluateFormulaField, type RelatedContext } from '@/items/bases/formula/cells';
import { evaluateRelatedField } from '@/items/bases/formula/related';
import { toJson } from '@/items/bases/formula/value';
import type { BaseDoc, BaseRow, CellValue, FieldDef } from '@/items/bases/types';
import { useBaseDocStore } from '@/stores/baseDocStore';
import { useBaseRowsStore } from '@/stores/baseRowsStore';

const isPending = (row: BaseRow): boolean => (row as BaseRow & { _pending?: boolean })._pending === true;

/** Results computed here, by row object (rows are replaced, never changed, when they change) and field. */
const cache = new WeakMap<BaseRow, Map<string, CellValue>>();

/** The related bases this device holds in full, for offline lookups, rollups and `{Orders}.Amount`. */
function relatedContext(doc: BaseDoc): RelatedContext {
  return {
    docOf: (id) => useBaseDocStore.getState().docs[id],
    rowsOf: (id) => {
      const open = useBaseRowsStore.getState().bases[id];
      return open?.complete ? open.rows : undefined;
    },
    zone: typeof doc.timeZone === 'string' ? doc.timeZone : undefined,
  };
}

function localValue(doc: BaseDoc, row: BaseRow, field: FieldDef): CellValue | undefined {
  const key = `${field.id}\u0000${JSON.stringify(field.config)}`;
  let byField = cache.get(row);
  if (byField?.has(key)) return byField.get(key);
  const related = relatedContext(doc);
  let value: CellValue | undefined;
  if (field.type === 'formula') value = toJson(evaluateFormulaField(doc, field, row, Date.now(), related));
  else {
    const v = evaluateRelatedField(doc, field, row, related);
    value = v === undefined ? undefined : toJson(v);
  }
  if (!byField) {
    byField = new Map();
    cache.set(row, byField);
  }
  byField.set(key, value);
  return value;
}

export function shownValue(doc: BaseDoc, row: BaseRow, field: FieldDef): CellValue {
  const computed = field.type === 'formula' || field.type === 'lookup' || field.type === 'rollup';
  if (computed && (isPending(row) || row.calc[field.id] === undefined)) {
    const local = localValue(doc, row, field);
    if (local !== undefined) return local;
  }
  return cellOf(row, field);
}

/** The data key a field conversion keeps the text of a cell that did not fit the new type under (`RawPrefix` on the server). */
const KEPT_PREFIX = '~';

/** The text a conversion kept for an empty cell that did not fit the field's new type, if there is one. */
export function keptText(row: BaseRow, field: FieldDef): string | undefined {
  const own = row.data[field.id];
  if (own !== undefined && own !== null && own !== '') return undefined;
  const kept = row.data[KEPT_PREFIX + field.id];
  return typeof kept === 'string' && kept !== '' ? kept : undefined;
}

/** Whether a computed cell is showing this device's own evaluation (it gets a dotted underline until the server confirms). */
export function isPendingValue(row: BaseRow, field: FieldDef): boolean {
  return field.type === 'formula' && isPending(row);
}
