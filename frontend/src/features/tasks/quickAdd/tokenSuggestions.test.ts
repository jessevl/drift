/**
 * @file tokenSuggestions.test.ts
 * @description Tests the suggestions of the quick-add line: lists and tags after #, dates after @, priorities after !, tags after +, and what accepting one writes.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applySuggestion, suggestionsAt } from './tokenSuggestions';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-09T12:00:00'));
});
afterEach(() => vi.useRealTimers());

const lists = [
  { id: 'reno', name: 'Renovation plan' },
  { id: 'work', name: 'Work' },
];
const tags = ['urgent', 'renovation'];

describe('suggestionsAt', () => {
  it('offers lists and tags after #', () => {
    const state = suggestionsAt('Buy paint #ren', 14, lists, tags);
    expect(state?.items.map((i) => i.insert)).toEqual(['#renovation-plan', '#renovation']);
    expect(state).toMatchObject({ start: 10, end: 14 });
  });

  it('puts what Enter will do first after #: the tag when no list reads as the word, with the lists that merely contain it below', () => {
    const more = [...lists, { id: 'hol', name: 'Holiday planning' }];
    const state = suggestionsAt('Send deck #planning', 19, more, tags);
    expect(state?.items.map((i) => [i.label, i.insert])).toEqual([
      ['New tag “planning”', '#planning'],
      ['Holiday planning', '#holiday-planning'],
    ]);
    expect(suggestionsAt('Buy #zzz', 8, lists, tags)?.items.map((i) => i.label)).toEqual(['New tag “zzz”']);
    expect(suggestionsAt('Buy #urgent', 11, lists, tags)?.items.map((i) => i.label)).toEqual(['Tag “urgent”']);
    expect(suggestionsAt('Buy #work', 9, lists, tags)?.items[0]).toMatchObject({ kind: 'list', label: 'Work' });
  });

  it('offers dates after @ with the date they mean', () => {
    const state = suggestionsAt('Pay @tom', 8, lists, tags);
    expect(state?.items).toEqual([{ key: 'date:tomorrow', kind: 'date', label: 'Tomorrow', hint: '2026-10-10', insert: '@tomorrow' }]);
  });

  it('offers the three priorities after a bare !', () => {
    expect(suggestionsAt('Fix !', 5, lists, tags)?.items.map((i) => i.insert)).toEqual(['!1', '!2', '!3']);
    expect(suggestionsAt('Fix !2', 6, lists, tags)).toBeNull();
  });

  it('offers known tags after +, and a new one for what is typed', () => {
    expect(suggestionsAt('Fix +urg', 8, lists, tags)?.items.map((i) => i.insert)).toEqual(['+urgent', '+urg']);
    expect(suggestionsAt('Fix +urgent', 11, lists, tags)?.items.map((i) => i.insert)).toEqual(['+urgent']);
  });

  it('offers nothing in plain text or when nothing matches', () => {
    expect(suggestionsAt('Plain title', 11, lists, tags)).toBeNull();
    expect(suggestionsAt('Buy @zzz', 8, lists, tags)).toBeNull();
  });
});

describe('applySuggestion', () => {
  it('replaces the token and leaves the caret after it', () => {
    const state = suggestionsAt('Fix +urg now', 8, lists, tags);
    if (!state?.items[0]) throw new Error('expected a suggestion');
    expect(applySuggestion('Fix +urg now', state, state.items[0])).toEqual({ value: 'Fix +urgent now', caret: 12 });
  });

  it('adds a space after a token at the end of the line', () => {
    const state = suggestionsAt('Fix !', 5, lists, tags);
    if (!state?.items[0]) throw new Error('expected a suggestion');
    expect(applySuggestion('Fix !', state, state.items[0])).toEqual({ value: 'Fix !1 ', caret: 7 });
  });

  it('offers the people of the workspace after @ and the sections of the list after /', () => {
    const extra = { members: [{ id: 'u1', name: 'Sam Vlug' }], sections: [{ id: 's1', name: 'Errands', list: 'work' }], defaultList: 'work' };
    expect(suggestionsAt('Call @sam', 9, lists, tags, extra)?.items).toEqual([{ key: 'person:u1', kind: 'person', label: 'Sam Vlug', hint: 'Assign', insert: '@sam' }]);
    const sections = suggestionsAt('Milk /er', 8, lists, tags, extra);
    expect(sections?.items.map((i) => i.insert)).toEqual(['/errands']);
    expect(sections).toMatchObject({ start: 5, end: 8 });
    expect(suggestionsAt('Milk /zz', 8, lists, tags, extra)).toBeNull();
  });
});
