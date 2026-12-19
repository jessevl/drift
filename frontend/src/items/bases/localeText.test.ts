/**
 * @file localeText.test.ts
 * @description Copy and paste round-trip in every locale: what a cell shows in de-DE, en-US, en-GB and fr-FR reads back to the same number, date, date-time and range, and ISO text is read everywhere.
 */
import { describe, expect, it } from 'vitest';
import { cellText, parseCellText, setCellNames } from './format';
import { dateOrder, numberSeparators, parseLocaleDate, parseLocaleNumber } from './localeText';
import type { FieldDef } from './types';

const field = (type: FieldDef['type'], config: FieldDef['config'] = {}): FieldDef => ({ id: 'f_x', name: 'X', type, config });
const LOCALES = ['de-DE', 'en-US', 'en-GB', 'fr-FR'];

describe('separators and date order come from Intl', () => {
  it('reads them per locale', () => {
    expect(numberSeparators('de-DE')).toEqual({ decimal: ',', group: '.' });
    expect(numberSeparators('en-US')).toEqual({ decimal: '.', group: ',' });
    expect(dateOrder('en-US')).toEqual(['month', 'day', 'year']);
    expect(dateOrder('de-DE')).toEqual(['day', 'month', 'year']);
  });
});

describe('numbers', () => {
  it('reads each locale and machine text', () => {
    expect(parseLocaleNumber('1.234,5', 'de-DE')).toBe(1234.5);
    expect(parseLocaleNumber('1,234.5', 'en-US')).toBe(1234.5);
    expect(parseLocaleNumber('1 234,5', 'fr-FR')).toBe(1234.5);
    expect(parseLocaleNumber('1 234,5', 'fr-FR')).toBe(1234.5);
    expect(parseLocaleNumber('1234.5', 'de-DE')).toBe(1234.5);
    expect(parseLocaleNumber('1.5', 'de-DE')).toBe(1.5);
    expect(parseLocaleNumber('1.234', 'de-DE')).toBe(1234);
    expect(parseLocaleNumber('1,234', 'en-US')).toBe(1234);
    expect(parseLocaleNumber('1.234.567', 'de-DE')).toBe(1234567);
    expect(parseLocaleNumber('−12,5 %', 'fr-FR')).toBe(-12.5);
    expect(parseLocaleNumber('(1,200.50)', 'en-US')).toBe(-1200.5);
    expect(parseLocaleNumber('1e3', 'de-DE')).toBe(1000);
    expect(parseLocaleNumber('1,2,3', 'en-US')).toBeNull();
    expect(parseLocaleNumber('many', 'en-US')).toBeNull();
  });

  it.each(LOCALES)('round-trips plain, currency and percent numbers in %s', (locale) => {
    const plain = field('number', { decimals: 2 });
    const money = field('number', { format: 'currency', currency: 'EUR' });
    const percent = field('number', { format: 'percent', decimals: 1 });
    for (const [f, value] of [[plain, 1234567.25], [plain, -0.5], [money, 1234.5], [percent, 12.5], [field('number'), 98765.4321]] as const) {
      const text = cellText(f, value, { locale });
      expect(parseCellText(f, text, { locale }), `${locale} ${text}`).toEqual({ ok: true, value });
    }
  });
});

describe('dates', () => {
  it('reads numeric dates in the locale order, month names and ISO', () => {
    expect(parseLocaleDate('01.03.2026', 'de-DE')).toBe('2026-03-01');
    expect(parseLocaleDate('3/1/2026', 'en-US')).toBe('2026-03-01');
    expect(parseLocaleDate('01/03/2026', 'en-GB')).toBe('2026-03-01');
    expect(parseLocaleDate('1 mars 2026', 'fr-FR')).toBe('2026-03-01');
    expect(parseLocaleDate('1. März 2026', 'de-DE')).toBe('2026-03-01');
    expect(parseLocaleDate('Mar 1, 2026, 10:30 PM', 'en-US')).toBe('2026-03-01T22:30');
    expect(parseLocaleDate('2026-03-01', 'fr-FR')).toBe('2026-03-01');
    expect(parseLocaleDate('31.02.2026', 'de-DE')).toBeNull();
    expect(parseLocaleDate('not a date', 'en-US')).toBeNull();
  });

  it.each(LOCALES)('round-trips dates, date-times and ranges in every display style in %s', (locale) => {
    for (const style of ['medium', 'short', 'long', 'iso'] as const) {
      const day = field('date', { dateFormat: style });
      const timed = field('date', { dateFormat: style, time: true });
      for (const [f, value] of [[day, '2026-03-01'], [day, '2026-11-22'], [timed, '2026-03-01T22:30'], [day, { start: '2026-03-01', end: '2026-04-15' }]] as const) {
        const text = cellText(f, value, { locale });
        expect(parseCellText(f, text, { locale }), `${locale} ${style} ${text}`).toEqual({ ok: true, value });
      }
    }
  });
});

describe('names instead of ids', () => {
  it('writes member, related row and link names when a resolver is installed', () => {
    setCellNames({ member: (id) => (id === 'u1' ? 'Ada' : undefined), row: (_base, id) => (id === 'r1' ? 'Row one' : undefined), item: (id) => (id === 'i1' ? 'Notes' : undefined) });
    try {
      expect(cellText(field('member', { multiple: true }), ['u1', 'u2'])).toBe('Ada, u2');
      expect(cellText(field('createdBy'), 'u1')).toBe('Ada');
      expect(cellText(field('relation', { target: 'b' }), ['r1'])).toBe('Row one');
      expect(cellText(field('item'), ['i1'])).toBe('Notes');
    } finally {
      setCellNames(null);
    }
    expect(cellText(field('member'), 'u1')).toBe('u1');
  });
});
