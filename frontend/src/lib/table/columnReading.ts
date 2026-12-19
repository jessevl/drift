/**
 * @file columnReading.ts
 * @description Reads a whole column the way its values were written: which way it writes ambiguous dates (31/01 or 01/31), which character it uses as the decimal separator (12,5 or 12.5), dates with a time of day, and a workbook number format (`"€"#,##0.00`, `0.0%`, `h:mm`) as a field's number format.
 * Used by: the bases import (detection and cell reading), the bases cell parser (`toIsoDate`).
 *
 * A single "03/04/2025" says nothing about its order, but a column with "31/01/2025" in it does: the column decides, and
 * the browser's locale only breaks a tie. The same goes for "1,234" (a thousand, or 1.234 in a column of "12,5").
 */
import type { NumberFormat } from './numberFormat';
import { analyzeNumber, parseDate, type NumberAnalysis } from './parseValues';

const pad = (n: number) => String(n).padStart(2, '0');

/** Whether a column writes ambiguous numeric dates month first (true), day first (false), or does not say (undefined). */
export function columnMonthFirst(texts: readonly string[]): boolean | undefined {
  for (const text of texts) {
    const match = /^\s*(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}\b/.exec(text);
    if (!match) continue;
    const [a, b] = [Number(match[1]), Number(match[2])];
    if (a > 12 && b <= 12) return false;
    if (b > 12 && a <= 12) return true;
  }
  return undefined;
}

/**
 * Reads a date with an optional time of day: "2025-01-31T14:30", "31/01/2025 14:30", "1/31/2025 2:30 PM", "31 Jan 2025".
 * Returns YYYY-MM-DD, or YYYY-MM-DDTHH:MM when the time is not midnight, or null. Ambiguous numeric dates follow
 * `monthFirst`, else the browser's locale.
 */
export function parseDateTime(input: string, monthFirst?: boolean): string | null {
  const text = input.trim();
  if (text === '') return null;
  const iso = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(text);
  if (iso) {
    const day = parseDate(iso[1] as string);
    if (!day) return null;
    return iso[2] === '00' && iso[3] === '00' ? day : `${day}T${iso[2]}:${iso[3]}`;
  }
  const timed = /^(.*?\d)[,\sT]+(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([ap])?\.?\s*m?\.?$/i.exec(text);
  if (timed) {
    const day = parseDate(timed[1] as string, monthFirst);
    let hours = Number(timed[2]);
    const minutes = Number(timed[3]);
    const half = timed[4]?.toLowerCase();
    if (!day || minutes > 59 || hours > 23 || (half && (hours < 1 || hours > 12))) return null;
    if (half === 'p' && hours < 12) hours += 12;
    if (half === 'a' && hours === 12) hours = 0;
    return hours === 0 && minutes === 0 ? day : `${day}T${pad(hours)}:${pad(minutes)}`;
  }
  return parseDate(text, monthFirst);
}

/** Whether a column of number text uses a comma (12,5) or a dot (12.5) as its decimal separator, when its values say. */
export function columnDecimalSeparator(texts: readonly string[]): ',' | '.' | undefined {
  let comma = false;
  let dot = false;
  for (const raw of texts) {
    const text = raw.replace(/[^\d.,]/g, '');
    const lastComma = text.lastIndexOf(',');
    const lastDot = text.lastIndexOf('.');
    if (lastComma !== -1 && lastDot !== -1) {
      if (lastComma > lastDot) comma = true;
      else dot = true;
    } else if (lastComma !== -1 && text.length - lastComma - 1 !== 3) comma = true;
    else if (lastDot !== -1 && text.length - lastDot - 1 !== 3) dot = true;
    else if (lastDot !== -1 && (text.split('.').length > 2)) comma = true; // 1.234.567: dots group, so a comma is the decimal
    else if (lastComma !== -1 && (text.split(',').length > 2)) dot = true;
  }
  if (comma && !dot) return ',';
  if (dot && !comma) return '.';
  return undefined;
}

/** Reads number text with a known decimal separator (from `columnDecimalSeparator`); without one, as `analyzeNumber` does. */
export function analyzeNumberWith(input: string, decimal?: ',' | '.'): NumberAnalysis | null {
  if (!decimal) return analyzeNumber(input);
  const group = decimal === ',' ? '.' : ',';
  // Drop the grouping character and write the decimal as a dot. analyzeNumber would read "1.234" as a grouped thousand,
  // so a number with a fraction gets a leading "0," that it reads as grouping, which settles the dot as the decimal.
  let text = input.split(group).join('');
  if (decimal === ',') text = text.replace(',', '.');
  if (text.includes('.')) text = text.replace(/\d/, '0,$&');
  const parsed = analyzeNumber(text);
  if (!parsed) return null;
  return { ...parsed, grouped: input.includes(group) };
}

/** Currency symbols a workbook format writes, by ISO code. */
const FORMAT_SYMBOLS: Record<string, string> = { '€': 'EUR', $: 'USD', '£': 'GBP', '¥': 'JPY', '₹': 'INR', '₽': 'RUB', '₩': 'KRW', '₺': 'TRY', '₪': 'ILS', 'CHF': 'CHF', 'kr': 'SEK', 'zł': 'PLN', 'R$': 'BRL' };

/** What a workbook cell's number format (`cell.z`) says about how the number reads. */
export type WorkbookFormat =
  | { kind: 'general' }
  | { kind: 'number'; format: NumberFormat }
  | { kind: 'date'; time: boolean }
  | { kind: 'time' };

/** Reads a workbook number format code: currency (symbol to ISO code), percent, decimals, dates with or without time, time only. */
export function readWorkbookFormat(code: string | undefined): WorkbookFormat {
  if (!code || /^general$/i.test(code.trim()) || code === '@') return { kind: 'general' };
  // The first section is the positive one; quoted text and escapes are not format letters.
  const section = code.split(';')[0] ?? code;
  const bare = section.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/\[(?!\$)[^\]]*\]/g, (m) => (/^\[[hms]+\]$/i.test(m) ? 'h' : ''));
  const decimals = (/0\.(0+)/.exec(bare)?.[1] ?? '').length;
  // A currency or locale tag ([$CAD], [$-409]) holds letters that are not date parts.
  const letters = bare.replace(/\[\$[^\]]*\]/g, '').replace(/E[+-]/g, '');
  if (/[yd]/i.test(letters) || (/m/i.test(letters) && !/[hs]/i.test(letters) && !/[0#?]/.test(letters))) {
    return { kind: 'date', time: /[hs]/i.test(letters) };
  }
  if (/[hs]/i.test(letters) && !/[0#?]/.test(letters.replace(/s\.0+/i, 's'))) return { kind: 'time' };
  if (bare.includes('%')) return { kind: 'number', format: { style: 'percent', decimals } };
  const currency = currencyOfFormat(section);
  if (currency) return { kind: 'number', format: { style: 'currency', currency, decimals } };
  if (/[0#]/.test(bare)) return { kind: 'number', format: { style: 'number', decimals, grouping: bare.includes(',') } };
  return { kind: 'general' };
}

/** The ISO code of the currency a format writes: `[$€-407]`, `[$EUR]`, `"€"`, `$`, `[$CHF]`. */
function currencyOfFormat(section: string): string | undefined {
  const bracket = /\[\$([^\]-]*)(?:-[0-9A-Fa-f]+)?\]/.exec(section);
  if (bracket?.[1]) {
    const sign = bracket[1].trim();
    if (/^[A-Z]{3}$/.test(sign)) return sign;
    return FORMAT_SYMBOLS[sign];
  }
  const quoted = /"([^"]+)"/.exec(section)?.[1]?.trim();
  if (quoted && FORMAT_SYMBOLS[quoted]) return FORMAT_SYMBOLS[quoted];
  if (quoted && /^[A-Z]{3}$/.test(quoted)) return quoted;
  const symbol = /[€$£¥₹₽₩₺₪]/.exec(section.replace(/"[^"]*"/g, ''))?.[0];
  return symbol ? FORMAT_SYMBOLS[symbol] : undefined;
}
