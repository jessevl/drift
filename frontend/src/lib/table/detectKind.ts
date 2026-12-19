/**
 * @file detectKind.ts
 * @description Works out what a column of table text is: a checkbox, number (with how it was written), date, URL, email, a choice among few values, or text, with the table paste parsers for numbers and dates. The one detector of every import: a page table that becomes a base and the bases import wizard.
 * Used by: `tableToBase`, for columns that had no stored type, and the bases import (features/bases/transfer/detect.ts).
 */
import type { NumberFormat } from './numberFormat';
import { detectNumberFormat } from './numberFormat';
import { parseDateTime } from './columnReading';
import { parseNumber } from './parseValues';

/** A choice column has at most this many distinct values, and fewer than a tenth as many as there are filled cells (as in the import wizard). */
export const CHOICE_MAX_DISTINCT = 50;
export const CHOICE_MAX_SHARE = 0.1;

export type DetectedKind = 'checkbox' | 'number' | 'date' | 'url' | 'email' | 'select' | 'longText' | 'text';

export interface Detection {
  kind: DetectedKind;
  /** Numbers: how they were written. */
  format?: NumberFormat;
  /** Select: the distinct values in order of first appearance. */
  options: string[];
}

const BOOLEAN_WORDS = new Set(['true', 'false', 'yes', 'no', 'checked', 'unchecked']);
const URL = /^https?:\/\/\S+$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Detects the kind of one column from its cell texts. An empty column is text. */
export function detectKind(texts: string[]): Detection {
  const filled = texts.map((t) => t.trim()).filter((t) => t !== '');
  const all = (test: (t: string) => boolean) => filled.length > 0 && filled.every(test);
  const plain = (kind: DetectedKind, extra: Partial<Detection> = {}): Detection => ({ kind, options: [], ...extra });

  if (all((t) => BOOLEAN_WORDS.has(t.toLowerCase()))) return plain('checkbox');
  // Dates first: "31.01.2025" also reads as a (grouped) number.
  if (all((t) => parseDateTime(t) !== null)) return plain('date');
  if (all((t) => parseNumber(t) !== null)) return plain('number', { format: detectNumberFormat(filled) });
  if (all((t) => URL.test(t))) return plain('url');
  if (all((t) => EMAIL.test(t))) return plain('email');

  const distinct = [...new Set(filled)];
  if (distinct.length <= CHOICE_MAX_DISTINCT && distinct.length < filled.length * CHOICE_MAX_SHARE) return plain('select', { options: distinct });
  if (filled.some((t) => t.length > 200 || t.includes('\n'))) return plain('longText');
  return plain('text');
}
