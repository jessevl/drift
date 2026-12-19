/**
 * @file fieldLabels.ts
 * @description A short name for a field's type ("Text", "Select · 5 options", "Currency") for the base's field list and a column header's tooltip.
 * Used by: the grid header, the side panel (about this base).
 */
import type { FieldDef, FieldType } from '@/items/bases/types';

const NAMES: Record<FieldType, string> = {
  text: 'Text',
  longText: 'Long text',
  number: 'Number',
  checkbox: 'Checkbox',
  select: 'Select',
  multiSelect: 'Multi-select',
  status: 'Status',
  date: 'Date',
  rating: 'Rating',
  progress: 'Progress',
  url: 'URL',
  email: 'Email',
  phone: 'Phone',
  member: 'Member',
  attachment: 'Attachment',
  relation: 'Link to a base',
  lookup: 'Lookup',
  rollup: 'Rollup',
  formula: 'Formula',
  autoNumber: 'Auto number',
  createdTime: 'Created time',
  lastEditedTime: 'Last edited time',
  createdBy: 'Created by',
  lastEditedBy: 'Last edited by',
  page: 'Page',
  item: 'Item link',
};

/** "Text", "Select · 5 options", "Currency" for a number shown as money. */
export function fieldTypeLabel(field: FieldDef): string {
  const options = field.config.options?.length ?? 0;
  if ((field.type === 'select' || field.type === 'multiSelect' || field.type === 'status') && options > 0) return `${NAMES[field.type]} · ${options} ${options === 1 ? 'option' : 'options'}`;
  if (field.type === 'number' && field.config.format === 'currency') return 'Currency';
  if (field.type === 'number' && field.config.format === 'percent') return 'Percent';
  return NAMES[field.type];
}
