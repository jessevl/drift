/**
 * @file numberFormat.ts
 * @description Guesses how a column of numbers was written (currency, percent, grouped thousands, decimals), so a table that becomes a base keeps showing "€53,166.00" as euros.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/utils/numberFormat.ts
 * Used by: `tableToBase`. The table itself stores and shows the text as typed; a base formats numbers by its field config.
 */
import { analyzeNumber } from './parseValues';

/** How a number reads: the plain number, a currency amount or a percentage. */
export type NumberFormat = {
  style: 'number' | 'currency' | 'percent';
  /** ISO 4217 code, used when style is 'currency' */
  currency?: string;
  /** Fixed number of decimals; undefined shows as many as the value has */
  decimals?: number;
  /** Thousands separators */
  grouping?: boolean;
};

/**
 * Guess a display format from how a column's values were written.
 * Returns undefined when the values look like plain numbers.
 */
export function detectNumberFormat(texts: string[]): NumberFormat | undefined {
  const parsed = texts.map((text) => analyzeNumber(text)).filter((n) => n !== null);
  if (parsed.length === 0) return undefined;

  const decimals = Math.max(...parsed.map((n) => n.fractionDigits));
  const sameDecimals = parsed.every((n) => n.fractionDigits === decimals);

  if (parsed.every((n) => n.percent)) {
    return { style: 'percent', decimals: sameDecimals ? decimals : undefined };
  }

  const currencies = new Set(parsed.map((n) => n.currency).filter(Boolean));
  if (currencies.size === 1 && parsed.filter((n) => n.currency).length >= parsed.length / 2) {
    return { style: 'currency', currency: [...currencies][0], decimals: sameDecimals ? decimals : undefined };
  }

  if (parsed.some((n) => n.grouped) || (sameDecimals && decimals > 0)) {
    return { style: 'number', decimals: sameDecimals && decimals > 0 ? decimals : undefined, grouping: true };
  }

  return undefined;
}
