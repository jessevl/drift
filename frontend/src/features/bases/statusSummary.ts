/**
 * @file statusSummary.ts
 * @description The status bar's words for a selection: how many cells it holds, and the sum and average of every number in it, over all its numeric columns and all its ranges (as a spreadsheet's status bar reads). Numbers show in the format of their field when every numeric column shares one.
 * Used by: the status bar.
 */
import { cellOf } from '@/items/bases/evaluate';
import { formatNumber } from '@/items/bases/format';
import type { BaseRow, FieldDef } from '@/items/bases/types';

/** One rectangle of the selection: its rows and its fields. */
export interface SelectedBlock {
  rows: BaseRow[];
  fields: FieldDef[];
}

const NUMERIC = new Set(['number', 'rating', 'progress', 'formula', 'rollup', 'lookup']);

/** "12 cells selected · Sum 1,234 · Average 102.8", or '' for a single cell. */
export function selectionSummary(blocks: SelectedBlock[], locale?: string): string {
  const seen = new Set<string>();
  let cells = 0;
  let sum = 0;
  let count = 0;
  const numericFields: FieldDef[] = [];
  for (const block of blocks) {
    for (const row of block.rows) {
      for (const field of block.fields) {
        const key = `${row.id}|${field.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        cells += 1;
        const value = NUMERIC.has(field.type) ? cellOf(row, field) : undefined;
        if (typeof value === 'number' && Number.isFinite(value)) {
          sum += value;
          count += 1;
          if (!numericFields.includes(field)) numericFields.push(field);
        }
      }
    }
  }
  if (cells < 2) return '';
  let text = `${cells.toLocaleString(locale)} cells selected`;
  if (count === 0) return text;
  const first = numericFields[0];
  const shared = first && numericFields.every((f) => f.type === first.type && f.config.format === first.config.format && f.config.currency === first.config.currency);
  const show = (n: number) => (shared && first && first.type === 'number' ? formatNumber(n, first, locale) : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n));
  text += ` · Sum ${show(sum)} · Average ${show(sum / count)}`;
  return text;
}
