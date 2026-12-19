/**
 * @file columnReading.test.ts
 * @description Tests of column-level reading: date order and decimal separator from a column's values, dates with times, and workbook number formats.
 */
import { describe, expect, it } from 'vitest';
import { analyzeNumberWith, columnDecimalSeparator, columnMonthFirst, parseDateTime, readWorkbookFormat } from './columnReading';

describe('columnMonthFirst', () => {
  it('lets one unambiguous value decide the order of the column', () => {
    expect(columnMonthFirst(['03/04/2025', '31/01/2025'])).toBe(false);
    expect(columnMonthFirst(['03/04/2025', '1/31/2025'])).toBe(true);
    expect(columnMonthFirst(['03/04/2025', '2025-01-31'])).toBeUndefined();
  });
});

describe('parseDateTime', () => {
  it('reads day-first and month-first dates as asked', () => {
    expect(parseDateTime('03/04/2025', false)).toBe('2025-04-03');
    expect(parseDateTime('03/04/2025', true)).toBe('2025-03-04');
    expect(parseDateTime('31.01.2025')).toBe('2025-01-31');
  });
  it('keeps a time of day, in 24 or 12 hours, and drops midnight', () => {
    expect(parseDateTime('31/01/2025 14:30', false)).toBe('2025-01-31T14:30');
    expect(parseDateTime('1/31/2025 2:30 PM', true)).toBe('2025-01-31T14:30');
    expect(parseDateTime('1/31/2025 12:05 am', true)).toBe('2025-01-31T00:05');
    expect(parseDateTime('2025-01-31T09:15:00Z')).toBe('2025-01-31T09:15');
    expect(parseDateTime('2025-01-31 00:00')).toBe('2025-01-31');
    expect(parseDateTime('Jan 31, 2025 10:30')).toBe('2025-01-31T10:30');
  });
  it('refuses what is not a date', () => {
    expect(parseDateTime('31/31/2025', false)).toBeNull();
    expect(parseDateTime('soon')).toBeNull();
    expect(parseDateTime('1/2/2025 25:00')).toBeNull();
  });
});

describe('decimal separators', () => {
  it('reads the separator from the column', () => {
    expect(columnDecimalSeparator(['1,234', '12,5'])).toBe(',');
    expect(columnDecimalSeparator(['1,234', '12.5'])).toBe('.');
    expect(columnDecimalSeparator(['1.234.567', '3'])).toBe(',');
    expect(columnDecimalSeparator(['1,234', '7'])).toBeUndefined();
  });
  it('reads numbers with the column separator', () => {
    expect(analyzeNumberWith('1,234', ',')?.value).toBe(1.234);
    expect(analyzeNumberWith('1.234,5', ',')?.value).toBe(1234.5);
    expect(analyzeNumberWith('€ 1.234,50', ',')).toMatchObject({ value: 1234.5, currency: 'EUR', grouped: true });
    expect(analyzeNumberWith('7,25', ',')?.value).toBe(7.25);
    expect(analyzeNumberWith('1,234', '.')?.value).toBe(1234);
    expect(analyzeNumberWith('1,234')?.value).toBe(1234);
  });
});

describe('readWorkbookFormat', () => {
  it('reads currencies, percents and decimals', () => {
    expect(readWorkbookFormat('"€"#,##0.00')).toEqual({ kind: 'number', format: { style: 'currency', currency: 'EUR', decimals: 2 } });
    expect(readWorkbookFormat('[$€-407] #,##0.00;-[$€-407] #,##0.00')).toMatchObject({ format: { currency: 'EUR' } });
    expect(readWorkbookFormat('[$CAD] 0')).toMatchObject({ format: { style: 'currency', currency: 'CAD', decimals: 0 } });
    expect(readWorkbookFormat('$#,##0_);($#,##0)')).toMatchObject({ format: { style: 'currency', currency: 'USD' } });
    expect(readWorkbookFormat('0.0%')).toEqual({ kind: 'number', format: { style: 'percent', decimals: 1 } });
    expect(readWorkbookFormat('#,##0.000')).toEqual({ kind: 'number', format: { style: 'number', decimals: 3, grouping: true } });
    expect(readWorkbookFormat('General')).toEqual({ kind: 'general' });
  });
  it('tells dates, date-times and times apart', () => {
    expect(readWorkbookFormat('m/d/yy')).toEqual({ kind: 'date', time: false });
    expect(readWorkbookFormat('dd/mm/yyyy hh:mm')).toEqual({ kind: 'date', time: true });
    expect(readWorkbookFormat('[$-409]mmmm d, yyyy')).toEqual({ kind: 'date', time: false });
    expect(readWorkbookFormat('h:mm AM/PM')).toEqual({ kind: 'time' });
    expect(readWorkbookFormat('[h]:mm:ss')).toEqual({ kind: 'time' });
    expect(readWorkbookFormat('mm:ss.0')).toEqual({ kind: 'time' });
  });
});
