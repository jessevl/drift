/**
 * @file dates.ts
 * @description Date arithmetic for formulas in UTC: reading an ISO date or date-time (a zone offset is turned into UTC), adding units (a month end stays in its month), the difference between two dates, ISO week numbers, weekdays and working days, and formatting with `YYYY MM DD HH mm ss` tokens. The twin of backend/internal/bases/formula/dates.go.
 * Used by: the formula function library.
 */
import { err, isErr, trimText, type V } from './value';

// ---------------------------------------------------------------------------------------------------------------------

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

export interface Parsed {
  ms: number;
  hasTime: boolean;
}

/** Date.UTC without its quirk of reading years 0 to 99 as 1900 to 1999. Months and days overflow as usual. */
export function utc(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): number {
  const t = new Date(Date.UTC(2000, 0, 1, h, mi, s));
  t.setUTCFullYear(y, mo, d);
  return t.getTime();
}

/** Reads an ISO date or date-time into UTC. */
export function parseDate(s: string): Parsed | null {
  const m = DATE_RE.exec(trimText(s));
  if (!m) return null;
  const [y, mo, d, h, mi, sec] = [m[1], m[2], m[3], m[4], m[5], m[6]].map((x) => (x === undefined ? 0 : Number(x))) as [number, number, number, number, number, number];
  let ms = utc(y, mo - 1, d, h, mi, sec);
  const back = new Date(ms);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || mi > 59 || sec > 59) return null;
  const off = m[7];
  if (off !== undefined && off !== 'Z') {
    const digits = off.slice(1).replace(':', '');
    const oh = Number(digits.slice(0, 2));
    const om = Number(digits.slice(2));
    if (oh > 23 || om > 59) return null;
    ms += (off[0] === '+' ? -1 : 1) * (oh * 60 + om) * 60_000;
  }
  return { ms, hasTime: m[4] !== undefined };
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

export function formatIso(ms: number, withTime: boolean): string {
  const d = new Date(ms);
  const day = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return withTime ? `${day}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : day;
}

export function dateOf(v: V): { ms: number; hasTime: boolean } | V {
  if (isErr(v)) return v;
  if (v.k === 'date' || v.k === 'str') {
    const p = parseDate(v.s);
    if (p) return p;
  }
  return err('#VALUE: not a date');
}

export const isParsed = (x: Parsed | V): x is Parsed => 'ms' in x;

export function addUnits(ms: number, n: number, unit: string): number | null {
  const d = new Date(ms);
  const parts = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()] as const;
  const [y, mo, day, h, mi, s] = parts;
  switch (unit) {
    case 'day':
      return utc(y, mo, day + n, h, mi, s);
    case 'week':
      return utc(y, mo, day + 7 * n, h, mi, s);
    case 'month':
      return addMonths(ms, n);
    case 'quarter':
      return addMonths(ms, 3 * n);
    case 'year':
      return addMonths(ms, 12 * n);
    case 'hour':
      return ms + n * 3_600_000;
    case 'minute':
      return ms + n * 60_000;
  }
  return null;
}

/** Moves a date by whole months, keeping the day inside the target month (January 31 plus a month is February 28). */
export function addMonths(ms: number, n: number): number {
  const d = new Date(ms);
  const first = utc(d.getUTCFullYear(), d.getUTCMonth() + n, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  const f = new Date(first);
  const days = new Date(utc(f.getUTCFullYear(), f.getUTCMonth() + 1, 0)).getUTCDate();
  return first + (Math.min(d.getUTCDate(), days) - 1) * 86_400_000;
}

/** The YYYY-MM-DD of a moment. */
export const dayKey = (ms: number): string => formatIso(ms, false);

/** Whether a day is Monday to Friday and not a holiday (holidays by YYYY-MM-DD). */
export function isWorkday(ms: number, holidays: ReadonlySet<string>): boolean {
  const wd = new Date(ms).getUTCDay();
  return wd !== 0 && wd !== 6 && !holidays.has(dayKey(ms));
}

export function diffUnits(a: number, b: number, unit: string): number | null {
  const diff = a - b;
  switch (unit) {
    case 'minute':
      return Math.trunc(diff / 60_000);
    case 'hour':
      return Math.trunc(diff / 3_600_000);
    case 'day':
      return Math.trunc(diff / 86_400_000);
    case 'week':
      return Math.trunc(diff / 604_800_000);
    case 'month':
    case 'quarter':
    case 'year': {
      const da = new Date(a);
      const db = new Date(b);
      let months = (da.getUTCFullYear() - db.getUTCFullYear()) * 12 + da.getUTCMonth() - db.getUTCMonth();
      const shifted = addUnits(b, months, 'month') ?? b;
      if (months > 0 && a < shifted) months--;
      else if (months < 0 && a > shifted) months++;
      if (unit === 'quarter') return Math.trunc(months / 3);
      if (unit === 'year') return Math.trunc(months / 12);
      return months;
    }
  }
  return null;
}

export const unitOf = (s: string): string => s.trim().toLowerCase().replace(/s$/, '');

export function isoWeekday(ms: number): number {
  const d = new Date(ms).getUTCDay();
  return d === 0 ? 7 : d;
}

export function isoWeek(ms: number): number {
  const d = new Date(ms);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow + 3); // the Thursday of this week decides the year
  const jan4 = utc(d.getUTCFullYear(), 0, 4);
  const week1Thursday = jan4 + (3 - ((new Date(jan4).getUTCDay() + 6) % 7)) * 86_400_000;
  return 1 + Math.round((d.getTime() - week1Thursday) / 604_800_000);
}

const TOKENS = ['YYYY', 'MMMM', 'dddd', 'MMM', 'ddd', 'YY', 'MM', 'DD', 'HH', 'mm', 'ss', 'M', 'D', 'H'];

export function formatWith(ms: number, layout: string): string {
  const d = new Date(ms);
  const chars = Array.from(layout);
  let out = '';
  for (let i = 0; i < chars.length; ) {
    const rest = chars.slice(i).join('');
    const tok = TOKENS.find((t) => rest.startsWith(t));
    if (!tok) {
      out += chars[i];
      i++;
      continue;
    }
    switch (tok) {
      case 'YYYY':
        out += pad(d.getUTCFullYear(), 4);
        break;
      case 'YY':
        out += pad(d.getUTCFullYear() % 100);
        break;
      case 'MMMM':
        out += MONTHS[d.getUTCMonth()] ?? '';
        break;
      case 'MMM':
        out += (MONTHS[d.getUTCMonth()] ?? '').slice(0, 3);
        break;
      case 'MM':
        out += pad(d.getUTCMonth() + 1);
        break;
      case 'M':
        out += String(d.getUTCMonth() + 1);
        break;
      case 'DD':
        out += pad(d.getUTCDate());
        break;
      case 'D':
        out += String(d.getUTCDate());
        break;
      case 'dddd':
        out += DAYS[d.getUTCDay()] ?? '';
        break;
      case 'ddd':
        out += (DAYS[d.getUTCDay()] ?? '').slice(0, 3);
        break;
      case 'HH':
        out += pad(d.getUTCHours());
        break;
      case 'H':
        out += String(d.getUTCHours());
        break;
      case 'mm':
        out += pad(d.getUTCMinutes());
        break;
      case 'ss':
        out += pad(d.getUTCSeconds());
        break;
    }
    i += tok.length;
  }
  return out;
}

