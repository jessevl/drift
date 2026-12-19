/**
 * @file suggestions.test.ts
 * @description Tests the suggestion helpers of the task input: friendly dates, the token under the caret (#list, @date, +tag, !priority), date completion and priority tokens.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dateSuggestionFor, friendlyToISO, getTokenAt, mapPriorityToken } from './suggestions';

// 2026-10-09 is a Friday.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-09T12:00:00'));
});
afterEach(() => vi.useRealTimers());

describe('friendlyToISO', () => {
  it('turns friendly words into dates', () => {
    expect(friendlyToISO('today')).toBe('2026-10-09');
    expect(friendlyToISO('Tomorrow')).toBe('2026-10-10');
    expect(friendlyToISO('next week')).toBe('2026-10-12');
    expect(friendlyToISO('nextweek')).toBe('2026-10-12');
    expect(friendlyToISO('next weekend')).toBe('2026-10-10');
    expect(friendlyToISO('next month')).toBe('2026-11-09');
  });

  it('a weekday is the next one, never today', () => {
    expect(friendlyToISO('friday')).toBe('2026-10-16');
    expect(friendlyToISO('monday')).toBe('2026-10-12');
  });

  it('reads ISO dates and gives nothing for junk', () => {
    expect(friendlyToISO('2027-01-02')).toBe('2027-01-02');
    expect(friendlyToISO('banana')).toBe('');
  });
});

describe('getTokenAt', () => {
  const lists = [{ title: 'Renovation plan' }];

  it('finds a #list token and a @date token under the caret', () => {
    expect(getTokenAt('Buy paint #ren', 14, lists)).toEqual({ type: 'list', start: 10, end: 14, token: 'ren' });
    expect(getTokenAt('Buy paint @tom', 14, lists)).toEqual({ type: 'date', start: 10, end: 14, token: 'tom' });
  });

  it('keeps a multi-word list name or date together while it is still a prefix', () => {
    expect(getTokenAt('Buy #renovation plan', 8, lists)?.token).toBe('renovation plan');
    expect(getTokenAt('Pay @next we', 8, lists)?.token).toBe('next we');
  });

  it('finds +tags and !priority tokens', () => {
    expect(getTokenAt('Fix +urg', 8, lists)).toEqual({ type: 'tag', start: 4, end: 8, token: 'urg' });
    expect(getTokenAt('Fix !', 5, lists)).toEqual({ type: 'prio', start: 4, end: 5, token: '' });
    expect(getTokenAt('Fix !2', 6, lists)).toEqual({ type: 'prio', start: 4, end: 6, token: '2' });
  });

  it('finds nothing in plain text', () => {
    expect(getTokenAt('Just a title', 12, lists)).toBeNull();
  });
});

describe('dateSuggestionFor', () => {
  it('completes friendly words', () => {
    expect(dateSuggestionFor('tom')).toBe('tomorrow');
    expect(dateSuggestionFor('fri')).toBe('friday');
    expect(dateSuggestionFor('next w')).toBe('next week');
    expect(dateSuggestionFor('')).toBe('');
  });
});

describe('mapPriorityToken', () => {
  it('maps 1, 2, 3 (with ! or p) to High, Medium, Low', () => {
    expect(mapPriorityToken('1')).toBe('High');
    expect(mapPriorityToken('!2')).toBe('Medium');
    expect(mapPriorityToken('p3')).toBe('Low');
    expect(mapPriorityToken('9')).toBeNull();
  });
});
