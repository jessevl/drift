/**
 * @file naturalPhrases.test.ts
 * @description Every natural phrase of the quick-add line (dates, "in N", repeats, time ranges, "at 3", "eod", "tmrw") and the words it says it did not understand. Today is Friday 2026-10-09, 12:00.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseQuickAdd } from './parseQuickAdd';
import { parseBareHour, parseTimeRange, timeRangeLabel } from './naturalPhrases';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-09T12:00:00'));
});
afterEach(() => vi.useRealTimers());

const read = (line: string) => parseQuickAdd(line, []);

describe('dates by month and day', () => {
  it.each([
    ['Party Dec 24', '2026-12-24', 'Party'],
    ['Party 24 dec', '2026-12-24', 'Party'],
    ['Taxes Mar 3', '2027-03-03', 'Taxes'],
    ['Flights 15 jan', '2027-01-15', 'Flights'],
    ['Cake 24th of December', '2026-12-24', 'Cake'],
    ['Call december 5th', '2026-12-05', 'Call'],
    ['Birthday oct 9', '2026-10-09', 'Birthday'],
    // A day of the last 30 days is that day (overdue), not next year's.
    ['Birthday oct 8', '2026-10-08', 'Birthday'],
    ['Birthday sep 1', '2027-09-01', 'Birthday'],
  ])('%s', (line, date, title) => {
    expect(read(line)).toMatchObject({ dueDate: date, title });
  });
  it('takes the "on" of a date with it', () => {
    expect(read('Pay rent on Dec 24')).toMatchObject({ title: 'Pay rent', dueDate: '2026-12-24' });
  });
  it('does not read a day that does not exist and says so', () => {
    const parsed = read('Party Feb 30');
    expect(parsed.dueDate).toBeUndefined();
    expect(parsed.unread).toEqual(['Feb 30']);
  });
});

describe('"the 1st"', () => {
  it('is the next such day of a month', () => {
    expect(read('Pay rent the 1st')).toMatchObject({ title: 'Pay rent', dueDate: '2026-11-01' });
    expect(read('Pay rent on the 15th')).toMatchObject({ title: 'Pay rent', dueDate: '2026-10-15' });
    expect(read('Bins the 9th').dueDate).toBe('2026-10-09');
    expect(read('Bins the 2nd').dueDate).toBe('2026-11-02');
  });
  it('uses the last day of a short month', () => {
    vi.setSystemTime(new Date('2026-02-10T12:00:00'));
    expect(read('Report the 31st').dueDate).toBe('2026-02-28');
  });
});

describe('"in N units"', () => {
  it('in 2 hours is a date and a time, rounded up to 5 minutes', () => {
    vi.setSystemTime(new Date('2026-10-09T12:03:00'));
    expect(read('Call back in 2 hours')).toMatchObject({ title: 'Call back', dueDate: '2026-10-09', dueTime: 14 * 60 + 5 });
  });
  it('in 2 hours late in the evening is tomorrow', () => {
    vi.setSystemTime(new Date('2026-10-09T23:00:00'));
    expect(read('Check in 2 hours')).toMatchObject({ dueDate: '2026-10-10', dueTime: 60 });
  });
  it('in 30 min', () => {
    expect(read('Tea in 30 min')).toMatchObject({ dueDate: '2026-10-09', dueTime: 12 * 60 + 30 });
  });
  it('in 3 days, in a week, in 2 months', () => {
    expect(read('Follow up in 3 days').dueDate).toBe('2026-10-12');
    expect(read('Follow up in a week').dueDate).toBe('2026-10-16');
    expect(read('Renew in 2 months').dueDate).toBe('2026-12-09');
  });
  it('leaves "in the kitchen" and "in 5 apples" alone', () => {
    expect(read('Clean in the kitchen')).toMatchObject({ title: 'Clean in the kitchen' });
    expect(read('Buy in 5 apples').title).toBe('Buy in 5 apples');
  });
});

describe('repeats', () => {
  it('every 2 days', () => {
    expect(read('Water plants every 2 days')).toMatchObject({ title: 'Water plants', dueDate: '2026-10-09', recurrence: { type: 'daily', interval: 2 } });
  });
  it('every other week', () => {
    expect(read('Clean every other week').recurrence).toMatchObject({ type: 'weekly', interval: 2 });
  });
  it('every other tue starts on the next Tuesday', () => {
    expect(read('Bins every other tue')).toMatchObject({ dueDate: '2026-10-13', recurrence: { type: 'weekly', interval: 2, weekDays: [2] } });
  });
  it('every 3 weeks, every 6 months', () => {
    expect(read('Haircut every 3 weeks').recurrence).toMatchObject({ type: 'weekly', interval: 3 });
    expect(read('Dentist every 6 months').recurrence).toMatchObject({ type: 'monthly', interval: 6 });
  });
  it('every weekday 7am typed in the evening starts the next morning', () => {
    vi.setSystemTime(new Date('2026-10-09T20:00:00')); // Friday evening
    expect(read('Gym every weekday 7am')).toMatchObject({ title: 'Gym', dueDate: '2026-10-12', dueTime: 7 * 60 });
    vi.setSystemTime(new Date('2026-10-07T20:00:00')); // Wednesday evening
    expect(read('Gym every weekday 7am').dueDate).toBe('2026-10-08');
  });
  it('every weekday 7am typed in the morning before 7 starts today', () => {
    vi.setSystemTime(new Date('2026-10-07T06:00:00'));
    expect(read('Gym every weekday 7am').dueDate).toBe('2026-10-07');
  });
  it('a typed day wins over the evening rule', () => {
    vi.setSystemTime(new Date('2026-10-09T20:00:00'));
    expect(read('Gym every day 7am tomorrow').dueDate).toBe('2026-10-10');
  });
});

describe('times', () => {
  it('3-4pm is a time and a length', () => {
    expect(read('Standup 3-4pm')).toMatchObject({ title: 'Standup', dueTime: 15 * 60, durationMinutes: 60 });
  });
  it.each([
    ['3pm-4:30pm', 15 * 60, 90],
    ['10-11:30am', 10 * 60, 90],
    ['11-1pm', 11 * 60, 120],
    ['14:00-15:30', 14 * 60, 90],
    ['9:30-10:15', 9 * 60 + 30, 45],
  ])('%s', (range, start, duration) => {
    expect(parseTimeRange(range)).toEqual({ start, duration });
  });
  it('a bare 3-4 is not a time', () => {
    expect(parseTimeRange('3-4')).toBeNull();
    expect(read('Score 3-4').title).toBe('Score 3-4');
  });
  it('labels a range', () => {
    expect(timeRangeLabel('3-4pm')).toBe('15:00 to 16:00');
  });
  it('at 3 is 15:00: 1-6 afternoon, 7-11 morning, 12 noon, 13+ as written', () => {
    expect(parseBareHour('3')).toBe(15 * 60);
    expect(parseBareHour('6:30')).toBe(18 * 60 + 30);
    expect(parseBareHour('7')).toBe(7 * 60);
    expect(parseBareHour('11')).toBe(11 * 60);
    expect(parseBareHour('12')).toBe(12 * 60);
    expect(parseBareHour('15')).toBe(15 * 60);
    expect(parseBareHour('25')).toBeNull();
    expect(parseBareHour('x')).toBeNull();
  });
  it('Dentist at 3 on friday leaves a clean title', () => {
    expect(read('Dentist at 3 on friday')).toMatchObject({ dueTime: 15 * 60, dueDate: '2026-10-16', title: 'Dentist' });
  });
  it('eod is 17:00', () => {
    expect(read('Send report eod')).toMatchObject({ title: 'Send report', dueTime: 17 * 60 });
    expect(read('Send report eod tomorrow')).toMatchObject({ dueTime: 17 * 60, dueDate: '2026-10-10' });
  });
  it('tmrw and tmr are tomorrow', () => {
    expect(read('Call tmrw')).toMatchObject({ title: 'Call', dueDate: '2026-10-10' });
    expect(read('Call tmr 5pm')).toMatchObject({ dueDate: '2026-10-10', dueTime: 17 * 60 });
    expect(read('Call @tmrw').dueDate).toBe('2026-10-10');
  });
});

describe('parts of the day', () => {
  // Today is Friday 2026-10-09, 12:00.
  it('tonight and this evening are today at 19:00', () => {
    expect(read('Buy milk tonight')).toMatchObject({ title: 'Buy milk', dueDate: '2026-10-09', dueTime: 19 * 60 });
    expect(read('Run this evening')).toMatchObject({ title: 'Run', dueDate: '2026-10-09', dueTime: 19 * 60 });
    expect(read('Buy milk tonight').unread).toBeUndefined();
  });
  it('this morning and this afternoon are today', () => {
    expect(read('Call the bank this morning')).toMatchObject({ title: 'Call the bank', dueDate: '2026-10-09', dueTime: 9 * 60 });
    expect(read('Walk this afternoon')).toMatchObject({ title: 'Walk', dueDate: '2026-10-09', dueTime: 15 * 60 });
  });
  it('morning, noon, afternoon and evening are times, with a date read on its own', () => {
    expect(read('Call mum tomorrow morning')).toMatchObject({ title: 'Call mum', dueDate: '2026-10-10', dueTime: 9 * 60 });
    expect(read('Lunch at noon')).toMatchObject({ title: 'Lunch', dueTime: 12 * 60 });
    expect(read('Lunch noon friday')).toMatchObject({ title: 'Lunch', dueTime: 12 * 60 });
    expect(read('Yoga saturday evening')).toMatchObject({ title: 'Yoga', dueDate: '2026-10-10', dueTime: 19 * 60 });
  });
  it('a part of the day that starts the line, or follows "the", stays in the title', () => {
    expect(read('Morning run')).toMatchObject({ title: 'Morning run' });
    expect(read('Run in the morning')).toMatchObject({ title: 'Run in the morning' });
    expect(read('Morning run').dueTime).toBeUndefined();
  });
});

describe('what is not understood', () => {
  it('says so for words that look like a date or a time of day', () => {
    expect(read('Call mom at midnight').unread).toEqual(['midnight']);
    expect(read('Party 31/31').unread).toEqual(['31/31']);
    expect(read('Run in the morning').unread).toEqual(['morning']);
    expect(read('Morning run').unread).toEqual(['Morning']);
  });
  it('says nothing for an ordinary title or a line that was read', () => {
    expect(read('Buy milk').unread).toBeUndefined();
    expect(read('Party Dec 24').unread).toBeUndefined();
  });
});

describe('"next <weekday>"', () => {
  it('is the weekday of next week, with "next" taken out of the title', () => {
    // 2026-10-09 is a Friday; next week starts on Monday 12 October.
    expect(parseQuickAdd('Book dentist next friday 3pm', [])).toMatchObject({ title: 'Book dentist', dueDate: '2026-10-16', dueTime: 900 });
    expect(parseQuickAdd('Book dentist next monday', [])).toMatchObject({ title: 'Book dentist', dueDate: '2026-10-12' });
    expect(parseQuickAdd('Plan next sunday', [])).toMatchObject({ title: 'Plan', dueDate: '2026-10-18' });
    expect(parseQuickAdd('Call on next tue', [])).toMatchObject({ title: 'Call', dueDate: '2026-10-13' });
  });
  it('is next week from a Monday and from a Sunday too', () => {
    vi.setSystemTime(new Date('2026-10-12T12:00:00'));
    expect(parseQuickAdd('Run next friday', []).dueDate).toBe('2026-10-23');
    vi.setSystemTime(new Date('2026-10-11T12:00:00'));
    expect(parseQuickAdd('Run next monday', []).dueDate).toBe('2026-10-12');
  });
  it('leaves its neighbours alone', () => {
    expect(parseQuickAdd('Pay rent next week', []).dueDate).toBe('2026-10-12');
    expect(parseQuickAdd('Buy next gen console', []).title).toBe('Buy next gen console');
    expect(parseQuickAdd('Read the next', []).title).toBe('Read the next');
    expect(parseQuickAdd('Call Friday', []).dueDate).toBe('2026-10-16');
  });
});

describe('"for <length>"', () => {
  it.each([
    ['Call mum for 30 min', 30],
    ['Call mum for 30 mins', 30],
    ['Call mum for 1 hour', 60],
    ['Call mum for 2 hours', 120],
    ['Call mum for 1.5 hours', 90],
    ['Call mum for an hour', 60],
    ['Call mum for 1h30', 90],
    ['Call mum for 1h30m', 90],
    ['Call mum for 45m', 45],
    ['Call mum for 1h', 60],
  ])('reads "%s" as %i minutes', (line, minutes) => {
    expect(parseQuickAdd(line, [])).toMatchObject({ title: 'Call mum', durationMinutes: minutes });
  });
  it('keeps words that are not lengths in the title', () => {
    expect(parseQuickAdd('Save for 30 days', []).durationMinutes).toBeUndefined();
    expect(parseQuickAdd('Save for 30 days', []).title).toBe('Save for 30 days');
    expect(parseQuickAdd('Cake for 3 people', []).title).toBe('Cake for 3 people');
    expect(parseQuickAdd('Wait for a bit', []).title).toBe('Wait for a bit');
  });
  it('reads a length next to a day and a time', () => {
    expect(parseQuickAdd('Call mum on sunday 18:00 for 30 min', [])).toMatchObject({ title: 'Call mum', dueDate: '2026-10-11', dueTime: 1080, durationMinutes: 30 });
  });
});

describe('dates of the last weeks, numbers and yesterday (today is Saturday 2026-12-12)', () => {
  beforeEach(() => vi.setSystemTime(new Date('2026-12-12T12:00:00')));
  const dayFirst = (line: string) => parseQuickAdd(line, [], { dayFirst: true });
  const monthFirst = (line: string) => parseQuickAdd(line, [], { dayFirst: false });

  it.each([
    ['Invoice 10 dec', '2026-12-10'],
    ['Invoice dec 10', '2026-12-10'],
    ['Invoice 15 nov', '2026-11-15'],
    ['Invoice 10 nov', '2027-11-10'],
    ['Invoice 24 dec', '2026-12-24'],
  ])('%s is within the last 30 days or the next one', (line, date) => {
    expect(read(line)).toMatchObject({ title: 'Invoice', dueDate: date });
  });

  it('reads yesterday', () => {
    const parsed = read('Pay invoice yesterday');
    expect(parsed).toMatchObject({ title: 'Pay invoice', dueDate: '2026-12-11' });
    expect(parsed.unread).toBeUndefined();
  });

  it('reads a numeric date in the order of the locale, and the other way when only that one is a date', () => {
    expect(dayFirst('Pay invoice 13/12 !2')).toMatchObject({ title: 'Pay invoice', dueDate: '2026-12-13', priority: 'Medium' });
    expect(monthFirst('Pay invoice 13/12')).toMatchObject({ title: 'Pay invoice', dueDate: '2026-12-13' });
    expect(dayFirst('Dentist 5/1')).toMatchObject({ title: 'Dentist', dueDate: '2027-01-05' });
    expect(monthFirst('Dentist 5/1')).toMatchObject({ title: 'Dentist', dueDate: '2027-05-01' });
    expect(dayFirst('Report 1/12').dueDate).toBe('2026-12-01');
    expect(dayFirst('Report 1/11').dueDate).toBe('2027-11-01');
    expect(dayFirst('Trip 3/2/2027')).toMatchObject({ title: 'Trip', dueDate: '2027-02-03' });
    expect(dayFirst('Trip 3.2.2027').dueDate).toBe('2027-02-03');
    expect(dayFirst('Trip 3/2/27').dueDate).toBe('2027-02-03');
  });

  it('leaves a number with a decimal point and a date that does not exist alone', () => {
    expect(dayFirst('Buy 1.5 kg flour')).toMatchObject({ title: 'Buy 1.5 kg flour' });
    expect(dayFirst('Buy 1.5 kg flour').dueDate).toBeUndefined();
    const bad = dayFirst('Party 31/31');
    expect(bad.dueDate).toBeUndefined();
    expect(bad.unread).toEqual(['31/31']);
  });
});
