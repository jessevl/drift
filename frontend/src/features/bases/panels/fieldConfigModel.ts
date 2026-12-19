/**
 * @file fieldConfigModel.ts
 * @description What the field settings need besides their components: the rollup aggregations, which field types have settings (computed and linked ones, and the plain ones with formats or options), whether a field's settings are complete enough to save, and why not.
 * Used by: the field settings editor and the field panel.
 */
import { expressionProblem } from '@/items/bases/formula/cells';
import type { BaseDoc, FieldConfig as Config, FieldDef, FieldType } from '@/items/bases/types';

export const ROLLUP_AGGREGATES: { id: string; label: string }[] = [
  { id: 'count', label: 'Count rows' },
  { id: 'countValues', label: 'Count values' },
  { id: 'countUnique', label: 'Count unique values' },
  { id: 'sum', label: 'Sum' },
  { id: 'average', label: 'Average' },
  { id: 'min', label: 'Min' },
  { id: 'max', label: 'Max' },
  { id: 'median', label: 'Median' },
  { id: 'range', label: 'Range' },
  { id: 'percentChecked', label: 'Percent checked' },
  { id: 'percentEmpty', label: 'Percent empty' },
  { id: 'earliest', label: 'Earliest date' },
  { id: 'latest', label: 'Latest date' },
  { id: 'join', label: 'Join values' },
];

/** The plain field types with settings of their own (FieldSettings.tsx): formats, a rating's scale, members, options. */
export const SETTINGS_TYPES: ReadonlySet<FieldType> = new Set(['number', 'date', 'rating', 'member', 'select', 'multiSelect', 'status']);

/** The field types that need settings beyond a name. */
export const NEEDS_CONFIG: ReadonlySet<FieldType> = new Set(['relation', 'lookup', 'rollup', 'formula']);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Whether the settings of a computed or linked field are complete enough to create or save it. */
export function configComplete(type: FieldType, config: Config): boolean {
  switch (type) {
    case 'lookup':
      return str(config.relation) !== '' && str(config.field) !== '';
    case 'rollup':
      return str(config.relation) !== '' && (str(config.field) !== '' || str(config.agg) === 'count' || str(config.agg) === '');
    case 'formula':
      return str(config.expression).trim() !== '';
    default:
      return true;
  }
}

/** Why the settings of a computed or linked field cannot be saved yet, or ''. */
export function configProblem(doc: BaseDoc, baseId: string, field: FieldDef | null, type: FieldType, config: Config): string {
  if (type === 'formula') return expressionProblem(doc, baseId, field, str(config.expression));
  return configComplete(type, config) ? '' : 'Choose the link field and the field to read';
}
