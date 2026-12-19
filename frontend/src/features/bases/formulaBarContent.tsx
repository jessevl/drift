/**
 * @file formulaBarContent.tsx
 * @description What the formula bar shows for the selected cell: its text, or for a formula cell its expression (with field names) and its value, which is this device's own value while the row's edit is on its way.
 * Used by: the base view.
 */
import type { ReactNode } from 'react';
import { cellText } from '@/items/bases/format';
import { expressionToNames } from '@/items/bases/formula/cells';
import type { BaseDoc, BaseRow, FieldDef } from '@/items/bases/types';
import { shownValue } from './shownValue';

/** What the bar shows for a cell: its text, or a formula's expression and value. */
export function barContent(doc: BaseDoc, row: BaseRow, field: FieldDef): ReactNode {
  const value = cellText(field, shownValue(doc, row, field));
  if (field.type !== 'formula') return value;
  const expression = typeof field.config.expression === 'string' ? expressionToNames(doc, field.config.expression) : '';
  return (
    <span className="flex min-w-0 items-center gap-3" data-testid="formula-bar-expression">
      <span className="min-w-0 truncate font-mono text-[12.5px]" title={expression}>
        ={expression}
      </span>
      <span className="flex-shrink-0 text-[var(--ink-2)]">{value === '' ? '(empty)' : value}</span>
    </span>
  );
}
