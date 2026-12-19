/**
 * @file textfmt.ts
 * @description text(value, format), the twin of backend/internal/bases/formula/textfmt.go: numbers and dates written with Excel-like format codes, a sane subset. Numbers: `0`, `#`, `.`, `,` (grouping; trailing commas divide by 1,000), `%`, `E+00`, up to three `;` sections, quoted literals and `\` escapes. Dates: yyyy yy, mmmm mmm mm m (minutes after h or before s), dddd ddd dd d, hh h, ss s and AM/PM. Rounding is half away from zero, before the digits are written.
 * Used by: the text() function (funcsText.ts).
 */
import { parseDate } from './dates';
import { str, toNum, toStr, trimText, type V } from './value';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A literal piece of a format, or one code character. */
type Part = { lit: string; code?: undefined } | { lit?: undefined; code: string };

function splitLayout(layout: string): Part[] {
  const out: Part[] = [];
  const rs = Array.from(layout);
  for (let i = 0; i < rs.length; i++) {
    const c = rs[i] ?? '';
    if (c === '"') {
      let j = i + 1;
      while (j < rs.length && rs[j] !== '"') j++;
      out.push({ lit: rs.slice(i + 1, Math.min(j, rs.length)).join('') });
      i = j;
    } else if (c === '\\' && i + 1 < rs.length) {
      out.push({ lit: rs[i + 1] ?? '' });
      i++;
    } else {
      out.push({ code: c });
    }
  }
  return out;
}

function isDateLayout(layout: string): boolean {
  let hasM = false;
  let hasDigit = false;
  for (const p of splitLayout(layout)) {
    const c = (p.code ?? '').toLowerCase();
    if ('ydhs'.includes(c) && c !== '') return true;
    if (c === 'm') hasM = true;
    if (c === '0' || c === '#') hasDigit = true;
  }
  return hasM && !hasDigit;
}

const pad2 = (n: number, width: number): string => (width >= 2 ? String(n).padStart(2, '0') : String(n));

function formatDate(ms: number, layout: string): string {
  const d = new Date(ms);
  const parts = splitLayout(layout);
  const toks: { lit?: string; code: string }[] = [];
  let ampm = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i] as Part;
    if (p.code === undefined) {
      toks.push({ lit: p.lit, code: '' });
      continue;
    }
    let rest = '';
    for (const q of parts.slice(i, i + 5)) {
      if (q.code === undefined) break;
      rest += q.code;
    }
    if (rest.toUpperCase().startsWith('AM/PM')) {
      toks.push({ code: 'ampm' });
      ampm = true;
      i += 4;
      continue;
    }
    const c = p.code.toLowerCase();
    if (!'ymdhs'.includes(c)) {
      toks.push({ lit: p.code, code: '' });
      continue;
    }
    let n = 1;
    while (i + n < parts.length && (parts[i + n]?.code ?? '').toLowerCase() === c) n++;
    toks.push({ code: c.repeat(n) });
    i += n - 1;
  }
  const minuteAt = (i: number): boolean => {
    for (let j = i - 1; j >= 0; j--) {
      const c = toks[j]?.code ?? '';
      if (c !== '' && c !== 'ampm') return c[0] === 'h';
    }
    for (let j = i + 1; j < toks.length; j++) {
      const c = toks[j]?.code ?? '';
      if (c !== '' && c !== 'ampm') return c[0] === 's';
    }
    return false;
  };
  return toks
    .map((k, i) => {
      if (k.code === '') return k.lit ?? '';
      if (k.code === 'ampm') return d.getUTCHours() < 12 ? 'AM' : 'PM';
      const w = k.code.length;
      switch (k.code[0]) {
        case 'y':
          return w <= 2 ? String(d.getUTCFullYear() % 100).padStart(2, '0') : String(d.getUTCFullYear()).padStart(4, '0');
        case 'm':
          if (minuteAt(i)) return pad2(d.getUTCMinutes(), w);
          if (w <= 2) return pad2(d.getUTCMonth() + 1, w);
          return w === 3 ? (MONTHS[d.getUTCMonth()] ?? '').slice(0, 3) : (MONTHS[d.getUTCMonth()] ?? '');
        case 'd':
          if (w <= 2) return pad2(d.getUTCDate(), w);
          return w === 3 ? (DAYS[d.getUTCDay()] ?? '').slice(0, 3) : (DAYS[d.getUTCDay()] ?? '');
        case 'h':
          return pad2(ampm ? ((d.getUTCHours() + 11) % 12) + 1 : d.getUTCHours(), w);
        default:
          return pad2(d.getUTCSeconds(), w);
      }
    })
    .join('');
}

function splitSections(layout: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  const rs = Array.from(layout);
  for (let i = 0; i < rs.length; i++) {
    let c = rs[i] ?? '';
    if (c === '"') inQuote = !inQuote;
    else if (c === '\\' && i + 1 < rs.length) {
      cur += c;
      c = rs[++i] ?? '';
    } else if (c === ';' && !inQuote) {
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out;
}

/** Half away from zero at d decimals (the number is not negative here). */
function roundAway(x: number, d: number): number {
  const p = Math.pow(10, d);
  return x * p >= 1e15 ? x : Math.round(x * p) / p;
}

function numberBlock(value: number, block: string[]): string {
  let abs = value;
  let trailing = 0;
  while (block.length > 0 && block[block.length - 1] === ',') {
    block = block.slice(0, -1);
    trailing++;
  }
  let intCodes: string[] = [];
  const fracCodes: string[] = [];
  const expCodes: string[] = [];
  let expSign = '';
  let section = 0;
  for (let i = 0; i < block.length; i++) {
    const c = block[i] ?? '';
    if (section < 2 && (c === 'E' || c === 'e')) {
      section = 2;
      expSign = block[i + 1] ?? '+';
      i++;
    } else if (section === 0 && c === '.') section = 1;
    else if (section === 0) intCodes.push(c);
    else if (section === 1 && c !== ',') fracCodes.push(c);
    else if (section === 2) expCodes.push(c);
  }
  while (intCodes.length > 0 && intCodes[intCodes.length - 1] === ',') {
    intCodes = intCodes.slice(0, -1);
    trailing++;
  }
  const grouping = intCodes.includes(',');
  const minInt = intCodes.filter((c) => c === '0').length;
  const intPlaces = intCodes.filter((c) => c === '0' || c === '#').length;
  const minFrac = fracCodes.filter((c) => c === '0').length;
  const maxFrac = fracCodes.length;
  abs /= Math.pow(1000, trailing);
  let exp = 0;
  if (expSign !== '' && abs !== 0) {
    exp = Math.floor(Math.log10(abs)) - (Math.max(1, intPlaces) - 1);
    abs /= Math.pow(10, exp);
    if (roundAway(abs, maxFrac) >= Math.pow(10, Math.max(1, intPlaces))) {
      abs /= 10;
      exp++;
    }
  }
  const digits = roundAway(abs, maxFrac).toFixed(maxFrac);
  let [intDigits = '', fracDigits = ''] = digits.split('.');
  while (fracDigits.length > minFrac && fracDigits.endsWith('0')) fracDigits = fracDigits.slice(0, -1);
  if (intDigits === '0' && minInt === 0) intDigits = '';
  intDigits = intDigits.padStart(minInt, '0');
  if (grouping && intDigits.length > 3) intDigits = intDigits.replace(/\B(?=(\d{3})+$)/g, ',');
  let out = fracDigits !== '' ? `${intDigits}.${fracDigits}` : intDigits;
  if (expSign !== '') out += `E${exp < 0 ? '-' : expSign === '+' ? '+' : ''}${String(Math.abs(exp)).padStart(expCodes.length, '0')}`;
  return out;
}

function formatNumber(n: number, layout: string): string {
  const sections = splitSections(layout);
  let section = sections[0] ?? '';
  let neg = n < 0;
  if (n < 0 && sections.length >= 2) {
    section = sections[1] ?? '';
    neg = false;
  } else if (n === 0 && sections.length >= 3) {
    section = sections[2] ?? '';
  }
  let abs = Math.abs(n);
  const parts = splitLayout(section);
  let start = -1;
  let end = -1;
  parts.forEach((p, i) => {
    const c = p.code;
    if (c === '0' || c === '#') {
      if (start < 0) start = i;
      end = i + 1;
    } else if (start >= 0 && (c === ',' || c === '.') && end === i) {
      end = i + 1;
    } else if (start >= 0 && (c === 'E' || c === 'e') && end === i && (parts[i + 1]?.code === '+' || parts[i + 1]?.code === '-')) {
      let j = i + 2;
      while (j < parts.length && parts[j]?.code === '0') j++;
      if (j > i + 2) end = j;
    }
  });
  if (parts.some((p) => p.code === '%')) abs *= 100;
  let out = neg && abs !== 0 ? '-' : '';
  parts.forEach((p, i) => {
    if (i === start) out += numberBlock(abs, parts.slice(start, end).map((q) => q.code ?? ''));
    if (start >= 0 && i >= start && i < end) return;
    out += p.code ?? p.lit ?? '';
  });
  return out;
}

/** A value written with a format code; a text that is not a number comes back as it is. */
export function formatText(v: V, layout: string): V {
  if (v.k === 'err') return v;
  if (isDateLayout(layout) && (v.k === 'date' || v.k === 'str')) {
    const t = parseDate(v.s);
    if (t) return str(formatDate(t.ms, layout));
  }
  if (v.k === 'null' || v.k === 'num' || v.k === 'bool') return str(formatNumber(toNum(v).v ?? 0, layout));
  if (v.k === 'str' && trimText(v.s) !== '') {
    const n = toNum(v);
    if (!n.e) return str(formatNumber(n.v, layout));
  }
  const s = toStr(v);
  return s.e ?? str(s.v);
}
