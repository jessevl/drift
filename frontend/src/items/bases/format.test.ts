/**
 * @file format.test.ts
 * @description Cell text: display and parsing are inverses for every typable field type, numbers honor their format, and text that does not fit a field is refused (so a paste can report it).
 */
import { describe, expect, it } from 'vitest';
import { buildDate, cellText, dateParts, formatNumber, parseCellText, toIsoDate, withDatePart } from './format';
import type { FieldDef } from './types';

const field = (type: FieldDef['type'], config: FieldDef['config'] = {}): FieldDef => ({ id: 'f_x', name: 'X', type, config });
const status = field('status', { options: [{ id: 'o1', name: 'To do' }, { id: 'o2', name: 'Done' }] });
const tags = field('multiSelect', { options: [{ id: 't1', name: 'Red' }, { id: 't2', name: 'Blue' }] });

describe('cellText', () => {
  it('shows selects by name, unknown ids as Unknown, and multi-selects joined', () => {
    expect(cellText(status, 'o2')).toBe('Done');
    expect(cellText(status, 'gone')).toBe('Unknown');
    expect(cellText(status, null)).toBe('');
    expect(cellText(tags, ['t1', 't2'])).toBe('Red, Blue');
  });

  it('formats numbers by the field', () => {
    expect(formatNumber(1234.5, field('number', { decimals: 2 }))).toMatch(/1,234\.50|1.234,50/);
    expect(formatNumber(12.5, field('number', { format: 'percent', decimals: 1 }))).toMatch(/12\.5|12,5/);
    expect(cellText(field('number', { format: 'currency', currency: 'EUR' }), 5)).toContain('5');
    expect(cellText(field('progress'), 41.6)).toBe('42%');
    expect(cellText(field('checkbox'), true)).toBe('true');
    expect(cellText(field('checkbox'), false)).toBe('');
  });

  it('shows dates and ranges', () => {
    expect(cellText(field('date'), '2026-03-01')).toContain('2026');
    expect(cellText(field('date'), { start: '2026-03-01', end: '2026-03-05' })).toContain('–');
  });

  it('lists attachment names', () => {
    expect(cellText(field('attachment'), [{ blob: 'a', name: 'one.png' }, { blob: 'b', name: 'two.pdf' }])).toBe('one.png, two.pdf');
  });
});

describe('parseCellText', () => {
  it('reads numbers with symbols and grouping, rejects words', () => {
    expect(parseCellText(field('number'), '$1,200.50')).toEqual({ ok: true, value: 1200.5 });
    expect(parseCellText(field('number'), '45%')).toEqual({ ok: true, value: 45 });
    expect(parseCellText(field('number'), '')).toEqual({ ok: true, value: null });
    expect(parseCellText(field('number'), 'many')).toEqual({ ok: false });
  });

  it('clamps ratings and progress', () => {
    expect(parseCellText(field('rating', { max: 5 }), '9')).toEqual({ ok: true, value: 5 });
    expect(parseCellText(field('progress'), '140')).toEqual({ ok: true, value: 100 });
  });

  it('reads checkboxes', () => {
    expect(parseCellText(field('checkbox'), 'Yes')).toEqual({ ok: true, value: true });
    expect(parseCellText(field('checkbox'), '')).toEqual({ ok: true, value: false });
    expect(parseCellText(field('checkbox'), 'maybe')).toEqual({ ok: false });
  });

  it('matches options by name or id, ignoring case', () => {
    expect(parseCellText(status, 'done')).toEqual({ ok: true, value: 'o2' });
    expect(parseCellText(status, 'o1')).toEqual({ ok: true, value: 'o1' });
    expect(parseCellText(status, 'nope')).toEqual({ ok: false });
    expect(parseCellText(tags, 'blue; red, blue')).toEqual({ ok: true, value: ['t2', 't1'] });
    expect(parseCellText(tags, 'red, green')).toEqual({ ok: false });
  });

  it('reads dates in several shapes', () => {
    expect(parseCellText(field('date'), '2026-03-01')).toEqual({ ok: true, value: '2026-03-01' });
    expect(toIsoDate('2026-03-01T10:00')).toBe('2026-03-01T10:00');
    expect(toIsoDate('not a date')).toBeNull();
    expect(toIsoDate('2026-13-45')).toBeNull();
  });

  it('reads numeric dates by locale or the given order, never by the US reading alone', () => {
    expect(toIsoDate('03/04/2026', false)).toBe('2026-04-03');
    expect(toIsoDate('03/04/2026', true)).toBe('2026-03-04');
    expect(toIsoDate('31/01/2026 14:30')).toBe('2026-01-31T14:30');
    expect(toIsoDate('31/31/2026')).toBeNull();
  });

  it('keeps a single line in a text field and refuses what cannot be typed', () => {
    expect(parseCellText(field('text'), 'a\n b')).toEqual({ ok: true, value: 'a b' });
    expect(parseCellText(field('longText'), 'a\nb')).toEqual({ ok: true, value: 'a\nb' });
    expect(parseCellText(field('relation'), 'x')).toEqual({ ok: false });
  });

  it('is the inverse of cellText for select and number fields', () => {
    const f = field('number');
    const parsed = parseCellText(f, cellText(f, 1234.5));
    expect(parsed).toEqual({ ok: true, value: 1234.5 });
    expect(parseCellText(status, cellText(status, 'o2'))).toEqual({ ok: true, value: 'o2' });
  });
});

describe('date cells keep their time and range', () => {
  it('keeps the time of a pasted date-time', () => {
    expect(toIsoDate('Mar 1, 2026 10:30')).toBe('2026-03-01T10:30');
    expect(toIsoDate('Mar 1, 2026')).toBe('2026-03-01');
  });
  it('edits one end of a range and keeps the other', () => {
    const range = { start: '2026-03-01', end: '2026-03-05' };
    expect(dateParts(range)).toEqual(range);
    expect(withDatePart(range, 'start', '2026-03-02')).toEqual({ start: '2026-03-02', end: '2026-03-05' });
    expect(withDatePart(range, 'end', '2026-03-09')).toEqual({ start: '2026-03-01', end: '2026-03-09' });
    expect(withDatePart('2026-03-01', 'start', '2026-03-04')).toBe('2026-03-04');
    expect(withDatePart(range, 'start', null)).toBeNull();
  });
});

describe('buildDate', () => {
  const day = field('date');
  const timed = field('date', { time: true });
  it('clears on an empty start and keeps a single date plain', () => {
    expect(buildDate(day, '', '2026-03-05')).toBeNull();
    expect(buildDate(day, '2026-03-01', null)).toBe('2026-03-01');
    expect(buildDate(day, '2026-03-01', '')).toBe('2026-03-01');
    expect(buildDate(day, '2026-03-01', '2026-03-01')).toBe('2026-03-01');
  });
  it('swaps a reversed range and trims to the field precision', () => {
    expect(buildDate(day, '2026-03-05', '2026-03-01')).toEqual({ start: '2026-03-01', end: '2026-03-05' });
    expect(buildDate(day, '2026-03-01T10:30', '2026-03-05T09:00')).toEqual({ start: '2026-03-01', end: '2026-03-05' });
    expect(buildDate(timed, '2026-03-01T10:30:15', '2026-03-01T09:00')).toEqual({ start: '2026-03-01T09:00', end: '2026-03-01T10:30' });
    expect(buildDate(day, '2026-03-01T10:30', '2026-03-01T18:00')).toBe('2026-03-01');
  });
});

describe('typed and pasted date ranges', () => {
  const day = field('date');
  const range = { start: '2026-03-01', end: '2026-03-05' };
  it('reads "to", dashes and the copy format', () => {
    for (const text of ['2026-03-01 to 2026-03-05', '2026-03-01 – 2026-03-05', '2026-03-01 — 2026-03-05', '2026-03-01 - 2026-03-05']) {
      expect(parseCellText(day, text)).toEqual({ ok: true, value: range });
    }
  });
  it('swaps a reversed range, collapses an equal one and refuses unreadable ends', () => {
    expect(parseCellText(day, '2026-03-05 to 2026-03-01')).toEqual({ ok: true, value: range });
    expect(parseCellText(day, '2026-03-01 to 2026-03-01')).toEqual({ ok: true, value: '2026-03-01' });
    expect(parseCellText(day, '2026-03-01 to soon')).toEqual({ ok: false });
  });
  it('round-trips a range through copy and paste, in a locale and with time', () => {
    for (const [f, value, locale] of [
      [day, range, undefined],
      [day, range, 'de-DE'],
      [field('date', { time: true }), { start: '2026-03-01T09:00', end: '2026-03-05T17:30' }, 'en-US'],
    ] as const) {
      expect(parseCellText(f, cellText(f, value, { locale }), { locale })).toEqual({ ok: true, value });
    }
  });
});
