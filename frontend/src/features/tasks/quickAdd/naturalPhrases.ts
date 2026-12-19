/**
 * @file naturalPhrases.ts
 * @description The date, time and repeat phrases of a quick-add line that are more than one plain word, and the words that look like a date but are not understood. Pure, so every phrase is tested.
 *
 * Read: "yesterday", a date in numbers ("13/12", "13/12/2026", "13.12.2026"; day and month in the order of the locale), "next friday" (the Friday of next week), "for 30 min" / "for 1 hour" / "for 1h30" (a length), "Dec 24", "24 dec", "24th of December" (a day of the last 30 days is that day, overdue; otherwise the next such day), "the 1st" (the next 1st of a month), "in 2 hours" / "in 30 min" (a date and a time, rounded up to 5 minutes), "in 3 days" / "in a week" / "in 2 months", "every 2 days", "every other week", "every other tue", "3-4pm" / "10-11:30am" / "14:00-15:30" (a time and a length), "at 3" (a time with no am or pm: 1 to 6 is the afternoon, 7 to 11 the morning, 12 noon, 13 to 23 as written), "eod" (17:00), "tonight" and "this evening" (today at 19:00), "this morning" (today at 09:00), "this afternoon" (today at 15:00), "morning" / "noon" ("at noon") / "afternoon" / "evening" after the first word and not after "the" (09:00, 12:00, 15:00, 19:00), and "tmrw" / "tmr" (tomorrow). A leading "on" of a date ("on the 1st", "on Dec 24") goes with it.
 * Not understood: a leftover word that looks like a date or a time of day (`12/24`, "midnight", a part of the day that starts the line, an invalid "Feb 30") is returned so the field can say it was ignored instead of leaving it in the title silently.
 * Used by: the quick-add parser (`parseQuickAdd.ts`) and the chip labels.
 */
import dayjs, { type Dayjs } from 'dayjs';
import { dateOrder } from '@/items/bases/localeText';
import type { RecurrencePattern } from '../types';

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5,
  jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};
const DAY_WORD = /^(\d{1,2})(?:st|nd|rd|th)?$/;
const ORDINAL = /^(\d{1,2})(?:st|nd|rd|th)$/;
const UNIT_WORDS: Record<string, 'minute' | 'hour' | 'day' | 'week' | 'month'> = {
  m: 'minute', min: 'minute', mins: 'minute', minute: 'minute', minutes: 'minute',
  h: 'hour', hr: 'hour', hrs: 'hour', hour: 'hour', hours: 'hour',
  d: 'day', day: 'day', days: 'day',
  w: 'week', wk: 'week', wks: 'week', week: 'week', weeks: 'week',
  month: 'month', months: 'month',
};
const REPEAT_UNITS: Record<string, RecurrencePattern['type']> = { day: 'daily', days: 'daily', week: 'weekly', weeks: 'weekly', month: 'monthly', months: 'monthly', year: 'yearly', years: 'yearly' };
const SHORT_DAYS: Record<string, number> = { sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6 };

/** Words that mean tomorrow. */
export const TOMORROW_ALIASES = new Set(['tmrw', 'tmr', 'tmrrw', 'tomorow']);
/** "eod" is the end of the working day. */
export const EOD_MINUTES = 17 * 60;

export interface PhraseRead {
  /** How many words it took. */
  words: number;
  kind: 'date' | 'time' | 'repeat' | 'duration';
  date?: string;
  /** Minutes after midnight. */
  time?: number;
  duration?: number;
  recurrence?: Pick<RecurrencePattern, 'type' | 'interval' | 'weekDays'>;
}

const clean = (word: string | undefined): string => (word ?? '').toLowerCase().replace(/[.,;!?]+$/, '');
const iso = (d: Dayjs): string => d.format('YYYY-MM-DD');

/** How far back a day and month without a year may be: within this many days it is that day, overdue ("10 dec" on 12 Dec), not next year's. */
export const RECENT_DAYS = 30;

/** A day and month without a year: the one of the last RECENT_DAYS days if there is one (it is overdue), else the next one; null when the day does not exist. */
function nearMonthDay(month: number, day: number, today: Dayjs): string | null {
  for (const year of [today.year() - 1, today.year(), today.year() + 1, today.year() + 4]) {
    const candidate = dayjs(new Date(year, month, day));
    if (candidate.month() !== month || candidate.date() !== day) continue;
    if (!candidate.isBefore(today.subtract(RECENT_DAYS, 'day'), 'day')) return iso(candidate);
  }
  return null;
}

/** `13/12`, `13/12/2026`, `13.12.2026`: a date in numbers, read in the order of the locale (`dayFirst`), or the other way when only that one is a date ("13/12" is the 13th in any order). A dot needs the year, so "1.5" stays a number. */
function numericDate(word: string, today: Dayjs, dayFirst: boolean): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/.exec(word) ?? /^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/.exec(word);
  if (!match) return null;
  const a = Number(match[1]);
  const b = Number(match[2]);
  const yearWord = match[3];
  const year = yearWord === undefined ? null : yearWord.length === 2 ? 2000 + Number(yearWord) : Number(yearWord);
  const read = (day: number, month: number): string | null => {
    if (month < 1 || month > 12 || day < 1) return null;
    if (year === null) return nearMonthDay(month - 1, day, today);
    const candidate = dayjs(new Date(year, month - 1, day));
    return candidate.month() === month - 1 && candidate.date() === day ? iso(candidate) : null;
  };
  return dayFirst ? (read(a, b) ?? read(b, a)) : (read(b, a) ?? read(a, b));
}

/** True when the locale writes the day before the month (nl, en-GB, de); the quick-add field passes it, tests set it. */
export function localeDayFirst(locale?: string): boolean {
  return dateOrder(locale).indexOf('day') < dateOrder(locale).indexOf('month');
}

function monthDay(words: readonly string[], i: number, today: Dayjs): { date: string; words: number } | null {
  const a = clean(words[i]);
  const b = clean(words[i + 1]);
  // "Dec 24", "december 24th"
  const month = MONTHS[a];
  const dayAfter = DAY_WORD.exec(b);
  if (month !== undefined && dayAfter) {
    const date = nearMonthDay(month, Number(dayAfter[1]), today);
    return date ? { date, words: 2 } : null;
  }
  // "24 dec", "24th of december", "3 march"
  const dayBefore = DAY_WORD.exec(a);
  if (!dayBefore) return null;
  const hasOf = b === 'of';
  const monthAfter = MONTHS[hasOf ? clean(words[i + 2]) : b];
  if (monthAfter === undefined) return null;
  const date = nearMonthDay(monthAfter, Number(dayBefore[1]), today);
  return date ? { date, words: hasOf ? 3 : 2 } : null;
}

/** "the 1st": the next such day of a month (today counts); a short month uses its last day. */
function theOrdinal(words: readonly string[], i: number, today: Dayjs): { date: string; words: number } | null {
  if (clean(words[i]) !== 'the') return null;
  const match = ORDINAL.exec(clean(words[i + 1]));
  const day = match ? Number(match[1]) : 0;
  if (day < 1 || day > 31) return null;
  const inMonth = (month: Dayjs) => month.date(Math.min(day, month.daysInMonth()));
  let candidate = inMonth(today.startOf('month'));
  if (candidate.isBefore(today, 'day')) candidate = inMonth(today.startOf('month').add(1, 'month'));
  return { date: iso(candidate), words: 2 };
}

/** "in 2 hours", "in 30 min", "in 3 days", "in a week", "in 2 months". */
function inAmount(words: readonly string[], i: number, now: Dayjs): PhraseRead | null {
  if (clean(words[i]) !== 'in') return null;
  const amountWord = clean(words[i + 1]);
  const amount = amountWord === 'a' || amountWord === 'an' ? 1 : /^\d{1,3}$/.test(amountWord) ? Number(amountWord) : 0;
  const unit = UNIT_WORDS[clean(words[i + 2])];
  if (amount < 1 || !unit) return null;
  if (unit === 'minute' || unit === 'hour') {
    // Rounded up to the next 5 minutes: "in 2 hours" at 14:03 is 16:05, not 16:03.
    const at = now.add(amount, unit);
    const rounded = at.minute(Math.ceil((at.minute() + (at.second() > 0 ? 1 : 0)) / 5) * 5).second(0);
    return { words: 3, kind: 'time', date: iso(rounded), time: rounded.hour() * 60 + rounded.minute() };
  }
  return { words: 3, kind: 'date', date: iso(now.add(amount, unit)) };
}

/** "next friday": the Friday of next week (weeks run Monday to Sunday here, like "next week"), whatever day today is. */
function nextWeekday(words: readonly string[], i: number, today: Dayjs): { date: string; words: number } | null {
  if (clean(words[i]) !== 'next') return null;
  const weekday = SHORT_DAYS[clean(words[i + 1])];
  if (weekday === undefined) return null;
  const nextMonday = today.add(7 - ((today.day() + 6) % 7), 'day');
  return { date: iso(nextMonday.add((weekday + 6) % 7, 'day')), words: 2 };
}

const LENGTH_UNITS: Record<string, number> = { m: 1, min: 1, mins: 1, minute: 1, minutes: 1, h: 60, hr: 60, hrs: 60, hour: 60, hours: 60 };

/** "for 30 min", "for 1 hour", "for 1.5 hours", "for an hour", "for 1h30": a length said in more than one word. One-word lengths ("for 30m") are read by the caller. */
function lengthPhrase(words: readonly string[], i: number): PhraseRead | null {
  if (clean(words[i]) !== 'for') return null;
  const amountWord = clean(words[i + 1]);
  const done = (minutes: number, count: number): PhraseRead | null => (minutes >= 1 && minutes <= 1440 ? { words: count, kind: 'duration', duration: Math.round(minutes) } : null);
  const split = /^(\d{1,2})h(\d{1,2})$/.exec(amountWord);
  if (split) return done(Number(split[1]) * 60 + Number(split[2]), 2);
  const amount = amountWord === 'a' || amountWord === 'an' ? 1 : /^\d{1,4}(?:\.\d+)?$/.test(amountWord) ? Number(amountWord) : 0;
  const unit = LENGTH_UNITS[clean(words[i + 2])];
  return amount > 0 && unit ? done(amount * unit, 3) : null;
}

/** "every 2 days", "every other week", "every other tue". */
function everyPhrase(words: readonly string[], i: number): PhraseRead | null {
  if (clean(words[i]) !== 'every') return null;
  const second = clean(words[i + 1]);
  if (second === 'other') {
    const unitWord = clean(words[i + 2]);
    const type = REPEAT_UNITS[unitWord] ?? REPEAT_UNITS[`${unitWord}s`];
    if (type) return { words: 3, kind: 'repeat', recurrence: { type, interval: 2 } };
    const weekday = SHORT_DAYS[unitWord];
    if (weekday !== undefined) return { words: 3, kind: 'repeat', recurrence: { type: 'weekly', interval: 2, weekDays: [weekday] } };
    return null;
  }
  const count = /^\d{1,2}$/.test(second) ? Number(second) : 0;
  const type = REPEAT_UNITS[clean(words[i + 2])];
  if (count >= 2 && type) return { words: 3, kind: 'repeat', recurrence: { type, interval: count } };
  return null;
}

/** One side of a range: `3`, `3pm`, `10:30`, `10:30am`. */
const SIDE = /^(\d{1,2})(?::(\d{2}))?(am|pm)?$/i;
const RANGE = /^([^-–]+)[-–]([^-–]+)$/;

function toMinutes(hour: number, minute: number, meridiem: string | undefined): number | null {
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    return ((hour % 12) + (meridiem === 'pm' ? 12 : 0)) * 60 + minute;
  }
  return hour > 23 ? null : hour * 60 + minute;
}

/** "3-4pm", "3pm-4pm", "10-11:30am", "14:00-15:30": the start and the length. A range needs an am/pm or a colon so "3-4" stays a title. */
export function parseTimeRange(word: string): { start: number; duration: number } | null {
  const range = RANGE.exec(clean(word));
  if (!range) return null;
  const left = SIDE.exec(range[1] ?? '');
  const right = SIDE.exec(range[2] ?? '');
  if (!left || !right) return null;
  const explicit = Boolean(left[3] ?? right[3] ?? (left[2] !== undefined && right[2] !== undefined ? ':' : ''));
  if (!explicit) return null;
  const leftMeridiem = left[3]?.toLowerCase();
  const rightMeridiem = right[3]?.toLowerCase();
  const end = toMinutes(Number(right[1]), Number(right[2] ?? 0), rightMeridiem);
  let start = toMinutes(Number(left[1]), Number(left[2] ?? 0), leftMeridiem ?? rightMeridiem);
  if (start === null || end === null) return null;
  // "11-1pm": the start cannot be after the end, so it is the morning.
  if (start >= end && leftMeridiem === undefined && rightMeridiem === 'pm') start = toMinutes(Number(left[1]), Number(left[2] ?? 0), 'am') ?? start;
  const duration = end - start;
  return duration >= 1 && duration <= 1440 ? { start, duration } : null;
}

/** "at 3" has no am or pm: 1 to 6 is the afternoon, 7 to 11 the morning, 12 noon, 13 to 23 as written. */
export function parseBareHour(word: string): number | null {
  const match = /^(\d{1,2})(?::(\d{2}))?$/.exec(clean(word));
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (hour < 1 || hour > 23 || minute > 59) return null;
  return (hour <= 6 ? hour + 12 : hour) * 60 + minute;
}

/** What the words from `i` say as a date, a time or a repeat of several words, or null when they say none. */
export function readPhrase(words: readonly string[], i: number, now: Dayjs = dayjs(), dayFirst = localeDayFirst()): PhraseRead | null {
  const today = now.startOf('day');
  const lower = clean(words[i]);
  if (lower === 'yesterday') return { words: 1, kind: 'date', date: iso(today.subtract(1, 'day')) };
  const numeric = numericDate(lower, today, dayFirst) ?? (lower === 'on' ? numericDate(clean(words[i + 1]), today, dayFirst) : null);
  if (numeric) return { words: lower === 'on' ? 2 : 1, kind: 'date', date: numeric };
  // A date's own "on" goes with it ("Pay rent on the 1st").
  const lead = lower === 'on' ? 1 : 0;
  const date = monthDay(words, i + lead, today) ?? theOrdinal(words, i + lead, today) ?? nextWeekday(words, i + lead, today);
  if (date) return { words: date.words + lead, kind: 'date', date: date.date };
  const length = lengthPhrase(words, i);
  if (length) return length;
  const amount = inAmount(words, i, now);
  if (amount) return amount;
  const every = everyPhrase(words, i);
  if (every) return every;
  const range = parseTimeRange(words[i] ?? '');
  if (range) return { words: 1, kind: 'time', time: range.start, duration: range.duration };
  if (lower === 'eod') return { words: 1, kind: 'time', time: EOD_MINUTES };
  return partOfDay(words, i, today);
}

/** The times the parts of the day stand for. */
export const PART_OF_DAY: Readonly<Record<string, number>> = { morning: 9 * 60, noon: 12 * 60, midday: 12 * 60, afternoon: 15 * 60, evening: 19 * 60, tonight: 19 * 60 };

/**
 * "tonight", "this morning" / "this afternoon" / "this evening": today at that time; "morning", "noon", "afternoon", "evening" alone:
 * that time (with "tomorrow morning" the date is read on its own). A bare part of the day that starts the line ("Morning run")
 * stays the title.
 */
function partOfDay(words: readonly string[], i: number, today: Dayjs): PhraseRead | null {
  const lower = clean(words[i]);
  if (lower === 'tonight') return { words: 1, kind: 'time', date: iso(today), time: PART_OF_DAY.tonight };
  const next = clean(words[i + 1]);
  if (lower === 'at' && (next === 'noon' || next === 'midday')) return { words: 2, kind: 'time', time: PART_OF_DAY[next] };
  // "in the morning" is left alone: "Run in the morning" reads as it was typed (flagged as not understood).
  if (clean(words[i - 1]) === 'the') return null;
  if (lower === 'this' && next !== 'tonight' && PART_OF_DAY[next] !== undefined && next !== 'noon' && next !== 'midday') return { words: 2, kind: 'time', date: iso(today), time: PART_OF_DAY[next] };
  const time = PART_OF_DAY[lower];
  if (time !== undefined && lower !== 'tonight' && i > 0) return { words: 1, kind: 'time', time };
  return null;
}

/** The label of a time chip that holds a range: "15:00 to 16:00". */
export function timeRangeLabel(raw: string): string | null {
  const range = parseTimeRange(raw);
  if (!range) return null;
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return `${hhmm(range.start)} to ${hhmm(range.start + range.duration)}`;
}

// Parts of the day are read; one that starts the line stays in the title and is flagged here.
const LOOSE_WORDS = new Set(['noon', 'midday', 'midnight', 'tonight', 'morning', 'afternoon', 'evening', 'eow', 'eom', 'fortnight']);

/** Leftover words of the title that look like a date or a time but were not read, in order. */
export function unreadDateWords(kept: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < kept.length; i++) {
    const word = kept[i] ?? '';
    const w = clean(word);
    const next = clean(kept[i + 1]);
    if (/^\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?$/.test(w)) out.push(word);
    else if (LOOSE_WORDS.has(w)) out.push(word);
    else if ((w === 'this' || w === 'next') && LOOSE_WORDS.has(next)) {
      out.push(`${word} ${kept[i + 1] ?? ''}`);
      i += 1;
    } else if (MONTHS[w] !== undefined && w.length >= 3 && DAY_WORD.test(next)) {
      // "Feb 30": a month and a day that is not one.
      out.push(`${word} ${kept[i + 1] ?? ''}`);
      i += 1;
    }
  }
  return out;
}
