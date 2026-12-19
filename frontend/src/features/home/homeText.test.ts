/**
 * @file homeText.test.ts
 * @description Tests the words on Home: the greeting for the time of day, the name to greet, and the reason line of every kind of suggestion.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import dayjs from 'dayjs';
import { makeItem } from '@/test-utils/items';
import { dueTodayLabel, factsLine, firstNameOf, greetingFor, lastEditBySomeoneElse, suggestionLine, whenLabel } from './homeText';

describe('factsLine', () => {
  const monday = dayjs('2026-10-19T18:00:00');
  it('gives the date', () => {
    expect(factsLine(monday)).toBe('Monday 19 October');
  });

  it('counts the tasks due today, and says nothing when there are none', () => {
    expect(dueTodayLabel(0)).toBeNull();
    expect(dueTodayLabel(1)).toBe('1 task due today');
    expect(dueTodayLabel(3)).toBe('3 tasks due today');
    expect(dueTodayLabel(27, 15)).toBe('27 tasks due today · 15 overdue');
    expect(dueTodayLabel(0, 2)).toBe('2 overdue');
  });
});

describe('lastEditBySomeoneElse', () => {
  const base = { item: makeItem({ id: 'b' }), at: '', actor: 'u2', count: 0 };
  it('finds the first edit by another person', () => {
    const mine = { ...base, reason: 'you_edited' as const, actorName: '' };
    const hers = { ...base, reason: 'edited_by' as const, actorName: 'Mila' };
    expect(lastEditBySomeoneElse([mine, hers])).toBe(hers);
    expect(lastEditBySomeoneElse([mine])).toBeUndefined();
  });
});

describe('greetingFor', () => {
  it('follows the hour', () => {
    expect([0, 11, 12, 17, 18, 23].map(greetingFor)).toEqual(['Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening']);
  });
});

describe('firstNameOf', () => {
  it('takes the first word of the name, else the start of the address', () => {
    expect(firstNameOf({ name: 'Jelle Verbeek', email: 'jelle@verbeek.example' })).toBe('Jelle');
    expect(firstNameOf({ name: '  ', email: 'mila@example.com' })).toBe('mila');
    expect(firstNameOf(null)).toBe('');
  });
});

describe('whenLabel', () => {
  const noon = new Date(2026, 9, 11, 12, 0, 0).getTime();
  it('is the clock time for today and a relative day otherwise', () => {
    const today = new Date(2026, 9, 11, 9, 42, 0).toISOString();
    expect(whenLabel(today, noon)).toBe('09:42');
    const yesterday = new Date(2026, 9, 10, 9, 42, 0).toISOString();
    expect(whenLabel(yesterday, noon)).toBe('yesterday');
    expect(whenLabel('not a date', noon)).toBe('');
  });
});

describe('suggestionLine', () => {
  const noon = new Date(2026, 9, 11, 12, 0, 0).getTime();
  const at = new Date(2026, 9, 11, 9, 42, 0).toISOString();
  it('says why each tile is there', () => {
    expect(suggestionLine({ reason: 'you_edited', at, actorName: '', count: 0 }, noon)).toBe('You · 09:42');
    expect(suggestionLine({ reason: 'you_opened', at, actorName: '', count: 0 }, noon)).toBe('You opened · 09:42');
    expect(suggestionLine({ reason: 'added_by', at, actorName: 'Mila', count: 0 }, noon)).toBe('Mila added · 09:42');
    expect(suggestionLine({ reason: 'edited_by', at, actorName: 'Mila', count: 0 }, noon)).toBe('Mila · 09:42');
    expect(suggestionLine({ reason: 'edited_by', at, actorName: '', count: 0 }, noon)).toBe('Someone · 09:42');
    expect(suggestionLine({ reason: 'due_today', at: '2026-10-11', actorName: '', count: 2 }, noon)).toBe('Due today · 2 tasks');
    expect(suggestionLine({ reason: 'due_today', at: '2026-10-11', actorName: '', count: 1 }, noon)).toBe('Due today · 1 task');
  });
});
