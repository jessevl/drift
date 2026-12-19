/**
 * @file format.test.ts
 * @description Tests the size formatting of the storage meter and the relative dates of the listings.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { countLabel, formatBytes, parseTime, relativeTime } from './format';

describe('formatBytes', () => {
  it.each([
    [0, '0 B'],
    [-5, '0 B'],
    [NaN, '0 B'],
    [512, '512 B'],
    [1024, '1.0 KB'],
    [1536, '1.5 KB'],
    [10 * 1024, '10 KB'],
    [1.9 * 1024 ** 3, '1.9 GB'],
    [5 * 1024 ** 4, '5.0 TB'],
    [2048 * 1024 ** 4, '2048 TB'],
  ])('formats %s as %s', (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });
});

describe('relativeTime', () => {
  const now = Date.parse('2026-03-10T12:00:00.000Z');

  it.each([
    ['2026-03-10 11:59:40.000Z', 'just now'],
    ['2026-03-10 11:55:00.000Z', '5 minutes ago'],
    ['2026-03-10 09:00:00.000Z', '3 hours ago'],
    ['2026-03-09 11:00:00.000Z', 'yesterday'],
    ['2026-03-05 12:00:00.000Z', '5 days ago'],
  ])('%s reads %s', (time, text) => {
    expect(relativeTime(time, now)).toBe(text);
  });

  it('shows the date for anything older than a month', () => {
    expect(relativeTime('2025-12-24 08:00:00.000Z', now)).toMatch(/Dec 24, 2025/);
  });

  it('reads PocketBase and ISO timestamps alike, and ignores garbage', () => {
    expect(parseTime('2026-03-10 12:00:00.000Z')).toBe(parseTime('2026-03-10T12:00:00.000Z'));
    expect(relativeTime('not a date', now)).toBe('');
  });
});

describe('countLabel', () => {
  it('uses the singular for one', () => {
    expect(countLabel(1)).toBe('1 item');
    expect(countLabel(0)).toBe('0 items');
    expect(countLabel(2, 'file', 'files')).toBe('2 files');
  });
});
