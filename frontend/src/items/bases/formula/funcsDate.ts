/**
 * @file funcsDate.ts
 * @description The date functions of the formula language, the twin of backend/internal/bases/formula/funcs_date.go: now (UTC) and today (in the base's time zone), building and reading dates, moving them by units (month ends stay in their month), differences, month ends, working days, formatting and date ranges.
 * Used by: the function registry (funcs.ts).
 */
import type { Fn } from './evaluate';
import { clampInt, eager, firstErr, one } from './funcsCore';
import { flatten } from './funcsMath';
import { addUnits, dateOf, dayKey, diffUnits, formatIso, formatWith, isParsed, isWorkday, isoWeek, isoWeekday, unitOf, utc } from './dates';
import { NULL, date, err, num, str, toNum, toStr, type V } from './value';

const MAX_WORKDAY_SPAN = 100_000;
const DAY = 86_400_000;

const zoneFormats = new Map<string, Intl.DateTimeFormat | null>();

/** Today's YYYY-MM-DD in a time zone (UTC when the zone is unset or unknown). */
export function dayIn(now: number, zone: string | undefined): string {
  if (!zone || zone === 'UTC') return formatIso(now, false);
  let f = zoneFormats.get(zone);
  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      f = null;
    }
    zoneFormats.set(zone, f);
  }
  if (!f) return formatIso(now, false);
  const parts = Object.fromEntries(f.formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  return `${parts.year ?? ''}-${parts.month ?? ''}-${parts.day ?? ''}`;
}

/** dateAdd (sign 1) and dateSub (sign -1): a date, an amount and a unit. */
function dateShift(a: V[], sign: number): V {
  if (a.length !== 3) return err('#ERROR: dateAdd needs a date, a number and a unit');
  const d = dateOf(a[0] as V);
  const n = toNum(a[1] as V);
  const u = toStr(a[2] as V);
  if (!isParsed(d)) return d;
  if (n.e || u.e) return (n.e ?? u.e) as V;
  const unit = unitOf(u.v);
  const out = addUnits(d.ms, sign * clampInt(n.v), unit);
  if (out === null) return err(`#VALUE: unknown unit ${u.v}`);
  return date(formatIso(out, d.hasTime || unit === 'hour' || unit === 'minute'));
}

/** The optional holidays argument at i: a date or a list of dates, by YYYY-MM-DD. */
function holidaySet(a: V[], i: number): Set<string> | V {
  const out = new Set<string>();
  if (i >= a.length) return out;
  for (const v of flatten([], a[i] as V)) {
    const t = dateOf(v);
    if (!isParsed(t)) return t;
    out.add(dayKey(t.ms));
  }
  return out;
}

const startOfDay = (ms: number): number => Math.floor(ms / DAY) * DAY;

function dateNum(f: (ms: number) => number): Fn {
  return one((v) => {
    const d = dateOf(v);
    return isParsed(d) ? num(f(d.ms)) : d;
  });
}

export const DATE_FUNCTIONS: Record<string, Fn> = {
  now: (ctx) => date(formatIso(ctx.env.now, true)),
  today: (ctx) => date(dayIn(ctx.env.now, ctx.env.zone)),
  date: eager((a) => {
    if (a.length !== 3) return err('#ERROR: date needs a year, month and day');
    const y = toNum(a[0] as V);
    const m = toNum(a[1] as V);
    const d = toNum(a[2] as V);
    const e = firstErr(y.e, m.e, d.e);
    if (e) return e;
    const [yv, mv, dv] = [y.v as number, m.v as number, d.v as number];
    if (Math.abs(yv) > 9999 || Math.abs(mv) > 120_000 || Math.abs(dv) > 3_660_000) return err('#NUM: the date is out of range');
    const ms = utc(Math.trunc(yv), Math.trunc(mv) - 1, Math.trunc(dv));
    const year = new Date(ms).getUTCFullYear();
    if (year < 0 || year > 9999) return err('#NUM: the date is out of range');
    return date(formatIso(ms, false));
  }),
  year: dateNum((ms) => new Date(ms).getUTCFullYear()),
  month: dateNum((ms) => new Date(ms).getUTCMonth() + 1),
  day: dateNum((ms) => new Date(ms).getUTCDate()),
  hour: dateNum((ms) => new Date(ms).getUTCHours()),
  minute: dateNum((ms) => new Date(ms).getUTCMinutes()),
  weekday: dateNum(isoWeekday),
  week: dateNum(isoWeek),
  dateadd: eager((a) => dateShift(a, 1)),
  datesub: eager((a) => dateShift(a, -1)),
  datediff: eager((a) => {
    if (a.length !== 3) return err('#ERROR: dateDiff needs two dates and a unit');
    const x = dateOf(a[0] as V);
    const y = dateOf(a[1] as V);
    const u = toStr(a[2] as V);
    if (!isParsed(x)) return x;
    if (!isParsed(y)) return y;
    if (u.e) return u.e;
    const n = diffUnits(x.ms, y.ms, unitOf(u.v));
    return n === null ? err(`#VALUE: unknown unit ${u.v}`) : num(n);
  }),
  edate: eager((a) => (a.length === 2 ? dateShift([a[0] as V, a[1] as V, str('month')], 1) : err('#ERROR: edate needs a date and a number of months'))),
  eomonth: eager((a) => {
    if (a.length !== 2) return err('#ERROR: eomonth needs a date and a number of months');
    const d = dateOf(a[0] as V);
    const n = toNum(a[1] as V);
    if (!isParsed(d)) return d;
    if (n.e) return n.e;
    const t = new Date(d.ms);
    return date(formatIso(utc(t.getUTCFullYear(), t.getUTCMonth() + clampInt(n.v) + 1, 0), false));
  }),
  workday: eager((a) => {
    if (a.length < 2 || a.length > 3) return err('#ERROR: workday needs a date, a number of days and optional holidays');
    const d = dateOf(a[0] as V);
    const n = toNum(a[1] as V);
    const holidays = holidaySet(a, 2);
    if (!isParsed(d)) return d;
    if (n.e) return n.e;
    if (!(holidays instanceof Set)) return holidays;
    let days = clampInt(n.v);
    if (Math.abs(days) > MAX_WORKDAY_SPAN) return err('#NUM: too many days');
    const step = days < 0 ? -1 : 1;
    days = Math.abs(days);
    let day = startOfDay(d.ms);
    while (days > 0) {
      day += step * DAY;
      if (isWorkday(day, holidays)) days--;
    }
    return date(formatIso(day, false));
  }),
  networkdays: eager((a) => {
    if (a.length < 2 || a.length > 3) return err('#ERROR: networkdays needs two dates and optional holidays');
    const x = dateOf(a[0] as V);
    const y = dateOf(a[1] as V);
    const holidays = holidaySet(a, 2);
    if (!isParsed(x)) return x;
    if (!isParsed(y)) return y;
    if (!(holidays instanceof Set)) return holidays;
    let from = startOfDay(x.ms);
    let to = startOfDay(y.ms);
    let sign = 1;
    if (to < from) [from, to, sign] = [to, from, -1];
    if (to - from > MAX_WORKDAY_SPAN * DAY) return err('#NUM: the dates are too far apart');
    let count = 0;
    for (let day = from; day <= to; day += DAY) if (isWorkday(day, holidays)) count++;
    return num(sign * count);
  }),
  dateformat: eager((a) => {
    if (a.length !== 2) return err('#ERROR: dateFormat needs a date and a format');
    const d = dateOf(a[0] as V);
    const layout = toStr(a[1] as V);
    if (!isParsed(d)) return d;
    return layout.e ?? str(formatWith(d.ms, layout.v));
  }),
  datestart: one((v) => (v.k === 'date' ? date(v.s) : NULL)),
  dateend: one((v) => (v.k === 'date' ? date(v.end ? v.end : v.s) : NULL)),
  todate: one((v) => {
    const d = dateOf(v);
    return isParsed(d) ? date(formatIso(d.ms, d.hasTime)) : d;
  }),
};
