/**
 * @file dashboardRange.ts
 * @description The two quick controls above a dashboard: the range (Month, 3 months, Year, All) over one date field, and the pick (an "All accounts" menu) over one choice field. Each turns into a condition that joins the dashboard's filter bar for the blocks that use it. The fields are the view's choice (`config.rangeField`, `config.pickField`), or the first date and the first choice field of the base.
 * Used by: the dashboard view.
 */
import { liveFields, type BaseDoc, type FieldDef, type FilterNode, type ViewDef } from '@/items/bases/types';

export type RangeId = 'month' | '3months' | 'year' | 'all';

export const RANGES: { id: RangeId; label: string }[] = [
  { id: 'month', label: 'Month' },
  { id: '3months', label: '3 months' },
  { id: 'year', label: 'Year' },
  { id: 'all', label: 'All' },
];

const DATE_FIELDS = new Set(['date']);
const PICK_FIELDS = new Set(['select', 'status']);

const iso = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The range saved with the view; a dashboard that never chose one shows everything. */
export function readRange(view: ViewDef): RangeId {
  const raw = view.config.range;
  return RANGES.find((r) => r.id === raw)?.id ?? 'all';
}

/** The condition of a range over a date field, or null for "All" (and for a base with no date field). `today` is the local day the ranges end in. */
export function rangeFilter(range: RangeId, fieldId: string, today: Date): FilterNode | null {
  if (fieldId === '') return null;
  switch (range) {
    case 'month':
      return { field: fieldId, op: 'thisMonth' };
    case 'year':
      return { field: fieldId, op: 'thisYear' };
    case '3months': {
      // From the first day of the month two months back to the last day of this month: three calendar months.
      const from = new Date(today.getFullYear(), today.getMonth() - 2, 1);
      const to = new Date(today.getFullYear(), today.getMonth() + 1, 0);
      return { field: fieldId, op: 'between', value: [iso(from), iso(to)] };
    }
    case 'all':
      return null;
  }
}

function chosen(doc: BaseDoc, saved: unknown, types: Set<string>): FieldDef | undefined {
  // A saved empty string means "none": the person turned the control off.
  if (saved === '') return undefined;
  const fields = liveFields(doc);
  const named = typeof saved === 'string' ? fields.find((f) => f.id === saved && types.has(f.type)) : undefined;
  return named ?? fields.find((f) => types.has(f.type));
}

/** The date field the range works on. */
export const rangeField = (doc: BaseDoc, view: ViewDef): FieldDef | undefined => chosen(doc, view.config.rangeField, DATE_FIELDS);

/** The choice field the pick menu offers. */
export const pickField = (doc: BaseDoc, view: ViewDef): FieldDef | undefined => chosen(doc, view.config.pickField, PICK_FIELDS);

/** The condition of a pick, or null for "all". */
export function pickFilter(field: FieldDef | undefined, optionId: string | null): FilterNode | null {
  return field && optionId ? { field: field.id, op: 'is', value: optionId } : null;
}

/** The dashboard's filter bar with the range and the pick joined to it. */
export function joinBar(bar: FilterNode, ...extra: (FilterNode | null)[]): FilterNode {
  const conditions = extra.filter((c): c is FilterNode => c !== null);
  return conditions.length === 0 ? bar : { all: [bar, ...conditions] };
}
