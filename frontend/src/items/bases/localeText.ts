/**
 * @file localeText.ts
 * @description Numbers and dates as the viewer's locale writes them, both ways: the decimal and group separators and the day-month-year order come from `Intl` (never from a table of our own), so text copied from a cell in de-DE ("1.234,5", "01.03.2026") or fr-FR ("1 234,5", "1 mars 2026") pastes back as the same value. ISO text (`1234.5`, `2026-03-01`) is always accepted.
 * Used by: items/bases/format.ts (cell text and parsing).
 *
 * The locale is a BCP 47 tag, or undefined for the viewer's own (what `Intl` picks by default). A dot in a locale that
 * groups with dots is read as grouping only where it groups digits by three ("1.234"); otherwise ("1.5") it is a
 * decimal point, as machine text writes it.
 */

export type DateStyle = 'medium' | 'short' | 'long' | 'iso';

interface Separators {
  decimal: string;
  group: string;
}

const separatorCache = new Map<string, Separators>();

/** The decimal and group separators of a locale, read from `Intl.NumberFormat` parts. */
export function numberSeparators(locale?: string): Separators {
  const key = locale ?? '';
  const known = separatorCache.get(key);
  if (known) return known;
  let decimal = '.';
  let group = ',';
  try {
    for (const part of new Intl.NumberFormat(locale).formatToParts(12345.6)) {
      if (part.type === 'decimal') decimal = part.value;
      if (part.type === 'group') group = part.value;
    }
  } catch {
    // An unknown locale tag reads as plain machine numbers.
  }
  const out = { decimal, group };
  separatorCache.set(key, out);
  return out;
}

const SPACES = /[\s\u00a0\u202f\u2009]/g;
const PLAIN = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

/** Reads a number written in the locale (or as plain machine text), ignoring currency symbols, letters and a percent sign. Null when it is not a number. */
export function parseLocaleNumber(text: string, locale?: string): number | null {
  let s = text.trim().replace(/[−‒–]/g, '-');
  if (s === '') return null;
  const negative = /^\(.*\)$/.test(s); // accounting style: (1,234.50)
  if (negative) s = s.slice(1, -1);
  // An exponent is only read in machine text; elsewhere letters are currency codes and units.
  if (!PLAIN.test(s)) s = s.replace(/[\p{L}\p{Sc}%]/gu, '');
  s = s.replace(SPACES, '').replace(/[’']/g, ',');
  if (s === '' || !/^[-+]?[\d.,]+(e[-+]?\d+)?$/i.test(s)) return null;
  const { decimal, group } = numberSeparators(locale);
  const dec = decimal === ',' ? ',' : '.';
  // The group mark as it reads after the clean-up above: spaces are gone, an apostrophe is a comma.
  const grp = group === '.' ? '.' : group === ',' || group === '’' || group === "'" ? ',' : '';
  if (s.includes('.') && s.includes(',')) {
    // Both marks: the one written last is the decimal mark, whatever the locale says.
    const last = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
    const before = s.slice(0, s.lastIndexOf(last)).split(last === '.' ? ',' : '.').join('');
    if (before.includes(last)) return null;
    s = `${before}.${s.slice(s.lastIndexOf(last) + 1)}`;
  } else {
    const mark = s.includes(',') ? ',' : s.includes('.') ? '.' : '';
    const count = mark ? s.split(mark).length - 1 : 0;
    const grouped = mark !== '' && new RegExp(`^[-+]?\\d{1,3}(\\${mark}\\d{3})+$`).test(s);
    if (count > 1) {
      // Several marks of one kind can only be grouping.
      if (!grouped) return null;
      s = s.split(mark).join('');
    } else if (count === 1) {
      s = mark !== dec && mark === grp && grouped ? s.replace(mark, '') : s.replace(mark, '.');
    }
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

/** The order of day, month and year in a locale's numeric dates, e.g. `['month', 'day', 'year']` in en-US. */
const orderCache = new Map<string, ('day' | 'month' | 'year')[]>();

export function dateOrder(locale?: string): ('day' | 'month' | 'year')[] {
  // Cached like the separators: building an Intl.DateTimeFormat per cell made a 100k-row import plan take seconds.
  const key = locale ?? '';
  const known = orderCache.get(key);
  if (known) return known;
  let out: ('day' | 'month' | 'year')[] = ['year', 'month', 'day'];
  try {
    const parts = new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(2026, 10, 22));
    const order = parts.map((p) => p.type).filter((t): t is 'day' | 'month' | 'year' => t === 'day' || t === 'month' || t === 'year');
    if (order.length === 3) out = order;
  } catch {
    // fall through to ISO order
  }
  orderCache.set(key, out);
  return out;
}

const monthCache = new Map<string, Map<string, number>>();

/** Month names (long and short, lowercase, without a trailing dot) of a locale and of English, to their number 1-12. */
function monthNames(locale?: string): Map<string, number> {
  const key = locale ?? '';
  const known = monthCache.get(key);
  if (known) return known;
  const names = new Map<string, number>();
  for (const tag of [locale, 'en']) {
    for (const month of ['long', 'short'] as const) {
      let format: Intl.DateTimeFormat;
      try {
        format = new Intl.DateTimeFormat(tag, { month, timeZone: 'UTC' });
      } catch {
        continue;
      }
      for (let m = 0; m < 12; m++) {
        const name = format.format(new Date(Date.UTC(2026, m, 15))).toLowerCase().replace(/\.$/, '');
        if (!names.has(name)) names.set(name, m + 1);
      }
    }
  }
  monthCache.set(key, names);
  return names;
}

const pad = (n: number) => String(n).padStart(2, '0');

function validDay(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const TIME = /(\d{1,2})[:h](\d{2})(?::(\d{2}))?\s*([ap])?\.?\s?m?\.?(?=\s|$)/i;

/**
 * Reads a date written in the locale ("01.03.2026", "3/1/2026", "1 mars 2026", "Mar 1, 2026, 10:30 AM") or as ISO into
 * an ISO date (or `YYYY-MM-DDTHH:MM` when a time is written), or null.
 */
export function parseLocaleDate(text: string, locale?: string): string | null {
  const t = text.trim();
  if (ISO.test(t)) {
    const d = new Date(t.length === 10 ? `${t}T00:00:00Z` : t);
    return Number.isNaN(d.getTime()) ? null : t;
  }
  let rest = t;
  let time = '';
  const clock = TIME.exec(rest);
  if (clock) {
    let hours = Number(clock[1]);
    const minutes = Number(clock[2]);
    const meridiem = clock[4]?.toLowerCase();
    if (meridiem === 'p' && hours < 12) hours += 12;
    if (meridiem === 'a' && hours === 12) hours = 0;
    if (hours > 23 || minutes > 59) return null;
    time = `${pad(hours)}:${pad(minutes)}`;
    rest = rest.slice(0, clock.index);
  }
  const tokens = rest.toLowerCase().match(/\p{L}+|\d+/gu) ?? [];
  const months = monthNames(locale);
  const numbers: string[] = [];
  let month = 0;
  for (const token of tokens) {
    if (/^\d+$/.test(token)) numbers.push(token);
    else if (month === 0 && months.has(token)) month = months.get(token) ?? 0;
    // Other words (weekdays, "at", "à") carry no part of the date.
  }
  let y = 0;
  let m = 0;
  let d = 0;
  if (month > 0) {
    m = month;
    const year = numbers.find((n) => n.length === 4 || Number(n) > 31);
    const day = numbers.find((n) => n !== year);
    if (!day) return null;
    d = Number(day);
    y = year ? Number(year) : new Date().getFullYear();
  } else {
    if (numbers.length !== 3) return null;
    const order = (numbers[0]?.length ?? 0) === 4 ? (['year', 'month', 'day'] as const) : dateOrder(locale);
    order.forEach((part, i) => {
      const n = Number(numbers[i]);
      if (part === 'year') y = n;
      else if (part === 'month') m = n;
      else d = n;
    });
  }
  if (y < 100) y += 2000;
  if (!validDay(y, m, d)) return null;
  const day = `${y}-${pad(m)}-${pad(d)}`;
  return time && time !== '00:00' ? `${day}T${time}` : day;
}

/** An ISO date or datetime in a display style of the locale; text that is not ISO comes back as it is. */
export function formatIsoDate(iso: string, options: { style?: DateStyle; withTime?: boolean; locale?: string; utc?: boolean } = {}): string {
  if (!/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso;
  const hasTime = iso.length > 10;
  // A formula's date-time is UTC without a zone mark (`utc`); it shows in the viewer's zone.
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/.test(iso);
  const d = new Date(hasTime ? (options.utc === true && !zoned ? `${iso}Z` : iso) : `${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  const showTime = hasTime && options.withTime === true;
  const style = options.style ?? 'medium';
  if (style === 'iso') return showTime ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}` : iso.slice(0, 10);
  const date: Intl.DateTimeFormatOptions = style === 'short' ? { year: 'numeric', month: '2-digit', day: '2-digit' } : { dateStyle: style };
  try {
    if (!showTime) return d.toLocaleDateString(options.locale, date);
    return style === 'short' ? d.toLocaleString(options.locale, { ...date, hour: '2-digit', minute: '2-digit' }) : d.toLocaleString(options.locale, { dateStyle: style, timeStyle: 'short' });
  } catch {
    return iso;
  }
}
