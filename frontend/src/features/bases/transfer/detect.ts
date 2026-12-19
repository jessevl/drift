/**
 * @file detect.ts
 * @description Guesses the field type and configuration of an imported column, with the page table's detector (`lib/table/detectKind`): checkbox, number (currency before or after, percent, decimal commas), date (by the column's own day/month order, else the locale), URL, email, select, long text, else text. A workbook adds what its cells say: number formats, dates with a time, hyperlinks and list validations.
 * Used by: the import session (column profiles) and the plan (configuration of new fields); the person can override every guess.
 */
import { columnDecimalSeparator, columnMonthFirst } from '@/lib/table/columnReading';
import { detectKind, type DetectedKind } from '@/lib/table/detectKind';
import { detectNumberFormat, type NumberFormat } from '@/lib/table/numberFormat';
import type { FieldConfig, FieldType } from '@/items/bases/types';
import { defaultConfig } from '../docOps';
import type { RawCell } from './tabular';

/** What a workbook says about a column besides its values. */
export interface ColumnHints {
  /** The number format most of the column's number cells carry. */
  number?: NumberFormat;
  /** Its date cells are formatted with a time of day. */
  time?: boolean;
  /** How many of its cells carry a hyperlink. */
  links?: number;
  /** The values of a list validation (a dropdown) on the column. */
  options?: string[];
}

/** How the text of a column is read into values: ambiguous dates, and the decimal separator. */
export interface ReadRules {
  monthFirst?: boolean;
  decimal?: ',' | '.';
}

export interface Detected {
  type: FieldType;
  /** For select: the distinct values, in order of first appearance. */
  options: string[];
  read: ReadRules;
}

const KIND_TYPES: Record<DetectedKind, FieldType> = { checkbox: 'checkbox', number: 'number', date: 'date', url: 'url', email: 'email', select: 'select', longText: 'longText', text: 'text' };

/** A cell as the text the detector reads. */
export function textOf(cell: RawCell): string {
  if (cell === null) return '';
  if (typeof cell === 'boolean') return cell ? 'true' : 'false';
  return String(cell);
}

function filled(values: readonly RawCell[]): RawCell[] {
  return values.filter((v) => v !== null && !(typeof v === 'string' && v.trim() === ''));
}

/** Numbers that are codes: a leading zero ("0123", a postcode or an id) or a phone number written in groups. */
const codeLike = (t: string): boolean => /^0\d/.test(t.trim()) || /^\+?\d[\d ]*\d$/.test(t.trim()) && /\d \d/.test(t) && !/^\d{1,3}( \d{3})+$/.test(t.trim());

/** How a column's text is read, from its own values. */
export function readRules(type: FieldType, values: readonly RawCell[]): ReadRules {
  const texts = values.filter((v): v is string => typeof v === 'string' && v.trim() !== '');
  if (type === 'date') return { monthFirst: columnMonthFirst(texts) };
  if (type === 'number' || type === 'rating' || type === 'progress') return { decimal: columnDecimalSeparator(texts) };
  return {};
}

/** Detects the type of one column. A column with no values is text. */
export function detectColumn(values: readonly RawCell[], hints: ColumnHints = {}): Detected {
  const cells = filled(values);
  const plain = (type: FieldType, options: string[] = []): Detected => ({ type, options, read: readRules(type, cells) });
  if (cells.length === 0) return plain('text');
  if ((hints.links ?? 0) * 2 >= cells.length) return plain('url');
  const texts = cells.map((c) => textOf(c).trim());
  if (hints.options && hints.options.length > 0) {
    const known = new Set(hints.options.map((o) => o.toLowerCase()));
    const inList = texts.filter((t) => known.has(t.toLowerCase())).length;
    if (inList >= texts.length * 0.9) return plain('select', [...hints.options]);
  }
  if (cells.every((c) => typeof c === 'boolean')) return plain('checkbox');
  const found = detectKind(texts);
  if (found.kind === 'number' && texts.some(codeLike)) {
    const distinct = [...new Set(texts)];
    return distinct.length <= 50 && distinct.length < texts.length * 0.1 ? plain('select', distinct) : plain('text');
  }
  return plain(KIND_TYPES[found.kind], found.options);
}

/**
 * The configuration a new field of a type starts with, from the column's values and the workbook's hints: a number
 * column keeps its currency, percent and decimals (the workbook's number format wins over the text), and a date column
 * with a time of day shows its time.
 */
export function importConfig(type: FieldType, values: readonly RawCell[], hints: ColumnHints = {}): FieldConfig {
  const cells = filled(values);
  if (type === 'number') {
    const texts = cells.filter((v): v is string => typeof v === 'string');
    const written = texts.length === cells.length && texts.length > 0 ? detectNumberFormat(texts) : undefined;
    const format = hints.number ?? written;
    if (!format) return defaultConfig(type);
    const config: FieldConfig = { format: format.style };
    if (format.style === 'currency' && format.currency) config.currency = format.currency;
    if (format.decimals !== undefined) config.decimals = format.decimals;
    return config;
  }
  if (type === 'date' && (hints.time || cells.some((v) => typeof v === 'string' && /[T ]\d{1,2}:\d{2}/.test(v) && !/[T ]00:00(:00)?\b/.test(v)))) return { time: true };
  return defaultConfig(type);
}
