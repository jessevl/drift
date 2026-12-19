/**
 * @file taskTime.test.ts
 * @description Tests the time helpers: formatting, snapping and reading quick-add words as times and lengths.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { formatDuration, formatMinutes, parseDurationWord, parseTimeWord, snapMinutes } from './taskTime';

describe('formatMinutes and formatDuration', () => {
  it('writes the 24-hour clock with a leading zero', () => {
    expect(formatMinutes(0)).toBe('00:00');
    expect(formatMinutes(510)).toBe('08:30');
    expect(formatMinutes(1439)).toBe('23:59');
  });

  it('writes lengths short', () => {
    expect(formatDuration(30)).toBe('30m');
    expect(formatDuration(60)).toBe('1h');
    expect(formatDuration(90)).toBe('1h 30m');
  });
});

describe('snapMinutes', () => {
  it('rounds to the nearest 15 minutes', () => {
    expect(snapMinutes(0)).toBe(0);
    expect(snapMinutes(7)).toBe(0);
    expect(snapMinutes(8)).toBe(15);
    expect(snapMinutes(607)).toBe(600);
    expect(snapMinutes(608)).toBe(615);
    expect(snapMinutes(50, 30)).toBe(60);
  });
});

describe('parseTimeWord', () => {
  it('reads 24-hour and am/pm times', () => {
    expect(parseTimeWord('10:00')).toBe(600);
    expect(parseTimeWord('17:45')).toBe(1065);
    expect(parseTimeWord('10am')).toBe(600);
    expect(parseTimeWord('9:30pm')).toBe(21 * 60 + 30);
    expect(parseTimeWord('12am')).toBe(0);
    expect(parseTimeWord('12pm')).toBe(720);
    expect(parseTimeWord('@8:05')).toBe(485);
  });

  it('does not read plain numbers or impossible times', () => {
    expect(parseTimeWord('10')).toBeNull();
    expect(parseTimeWord('25:00')).toBeNull();
    expect(parseTimeWord('10:75')).toBeNull();
    expect(parseTimeWord('13pm')).toBeNull();
    expect(parseTimeWord('0am')).toBeNull();
    expect(parseTimeWord('2026-10-09')).toBeNull();
    expect(parseTimeWord('friday')).toBeNull();
  });
});

describe('parseDurationWord', () => {
  it('reads minutes, hours and both', () => {
    expect(parseDurationWord('30m')).toBe(30);
    expect(parseDurationWord('45min')).toBe(45);
    expect(parseDurationWord('1h')).toBe(60);
    expect(parseDurationWord('2hr')).toBe(120);
    expect(parseDurationWord('1h30m')).toBe(90);
    expect(parseDurationWord('90m')).toBe(90);
  });

  it('rejects words that are not lengths', () => {
    expect(parseDurationWord('')).toBeNull();
    expect(parseDurationWord('30')).toBeNull();
    expect(parseDurationWord('0m')).toBeNull();
    expect(parseDurationWord('25h')).toBeNull();
    expect(parseDurationWord('minutes')).toBeNull();
  });
});
