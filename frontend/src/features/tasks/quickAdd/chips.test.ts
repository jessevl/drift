/**
 * @file chips.test.ts
 * @description Tests the quick-add chips: finished words become chips, a word being typed does not, Backspace brings a chip back as text, and the labels and the preview.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chipLabel, chipLine, commitChips, previewParts, unchipLast, type ChipState } from './chips';
import { parseQuickAdd } from './parseQuickAdd';

// 2026-10-09 is a Friday.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-09T12:00:00'));
});
afterEach(() => vi.useRealTimers());

const lists = [{ id: 'reno', name: 'Renovation plan' }];
const empty: ChipState = { chips: [], value: '' };

describe('commitChips', () => {
  it('leaves a word that is still being typed alone', () => {
    const state = { chips: [], value: 'Order skirting boards Friday' };
    expect(commitChips(state, lists)).toBe(state);
  });

  it('turns the finished token words into chips and keeps the title text', () => {
    const next = commitChips({ chips: [], value: 'Order skirting boards Friday ' }, lists);
    expect(next.chips).toEqual([{ raw: 'Friday', kind: 'date' }]);
    expect(next.value).toBe('Order skirting boards ');
  });

  it('reads a two-word date phrase as one chip', () => {
    expect(commitChips({ chips: [], value: 'Plan next week ' }, lists).chips).toEqual([{ raw: 'next week', kind: 'date' }]);
  });

  it('tells a list from a tag and reads priorities', () => {
    const next = commitChips({ chips: [], value: 'Buy #renovation-plan #urgent !2 ' }, lists);
    expect(next.chips.map((c) => c.kind)).toEqual(['list', 'tag', 'priority']);
    expect(next.value).toBe('Buy ');
  });

  it('turns a time and a length into chips once they are finished', () => {
    const next = commitChips({ chips: [], value: 'Call plumber Friday 10am for 30m ' }, lists);
    expect(next.chips).toEqual([
      { raw: 'Friday', kind: 'date' },
      { raw: '10am', kind: 'time' },
      { raw: 'for 30m', kind: 'duration' },
    ]);
    expect(next.value).toBe('Call plumber ');
    expect(commitChips({ chips: [], value: 'Call plumber for ' }, lists).chips).toEqual([]);
  });

  it('puts a second date back in the text', () => {
    const first = commitChips({ chips: [], value: 'Pay Friday ' }, lists);
    const second = commitChips({ chips: first.chips, value: `${first.value}tomorrow ` }, lists);
    expect(second.chips).toHaveLength(1);
    expect(second.value).toBe('Pay tomorrow ');
  });
});

describe('unchipLast', () => {
  it('turns the last chip back into text', () => {
    const state = { chips: [{ raw: 'Friday', kind: 'date' as const }, { raw: '!2', kind: 'priority' as const }], value: '' };
    expect(unchipLast(state)).toEqual({ chips: [{ raw: 'Friday', kind: 'date' }], value: '!2' });
    expect(unchipLast(empty)).toBe(empty);
  });
});

describe('the line and the labels', () => {
  // Read inside the tests: the fake clock is set by `beforeEach`.
  const read = () => {
    const state = commitChips({ chips: [], value: 'Order boards Friday #renovation-plan !2 ' }, lists);
    return { state, parsed: parseQuickAdd(chipLine(state.chips, state.value), lists) };
  };

  it('reads the chips and the text together', () => {
    expect(read().parsed).toMatchObject({ title: 'Order boards', dueDate: '2026-10-16', priority: 'Medium', list: 'reno' });
  });

  it('labels each chip', () => {
    const { state, parsed } = read();
    expect(state.chips.map((c) => chipLabel(c, parsed, lists))).toEqual(['Friday', 'Renovation plan', 'P2']);
  });

  it('labels and previews a time and a length', () => {
    const state = commitChips({ chips: [], value: 'Call Friday 9:30am for 1h30m ' }, lists);
    const parsed = parseQuickAdd(chipLine(state.chips, state.value), lists);
    expect(state.chips.map((c) => chipLabel(c, parsed, lists))).toEqual(['Friday', '09:30', '1h 30m']);
    expect(previewParts(parsed, 'Inbox').rest).toEqual(['Friday 16 Oct, 09:30', 'for 1h 30m']);
    expect(previewParts(parseQuickAdd('Call 10am', []), 'Inbox').rest).toEqual(['today, 10:00']);
  });

  it('previews where the task lands', () => {
    expect(previewParts(read().parsed, 'Renovation plan')).toEqual({ list: 'Renovation plan', rest: ['Friday 16 Oct', 'priority 2'] });
    expect(previewParts(parseQuickAdd('Just a title', []), 'Inbox')).toEqual({ list: 'Inbox', rest: [] });
    expect(previewParts(parseQuickAdd('Just a title', []), 'Inbox', '2026-10-09').rest).toEqual(['Friday 9 Oct']);
  });
});

describe('the preview says what is new and what is past', () => {
  it('names a tag the workspace does not have yet, not one it has', () => {
    const parsed = parseQuickAdd('Send deck #work #home', []);
    expect(previewParts(parsed, 'Inbox', undefined, {}, ['home']).rest).toEqual(['new tag #work']);
  });

  it('says a date is overdue, and the year when it is not this one', () => {
    vi.setSystemTime(new Date('2026-12-12T12:00:00'));
    expect(previewParts(parseQuickAdd('Pay 10 dec', []), 'Inbox').rest).toEqual(['Thursday 10 Dec, overdue']);
    expect(previewParts(parseQuickAdd('Pay yesterday', []), 'Inbox').rest).toEqual(['Friday 11 Dec, overdue']);
    expect(previewParts(parseQuickAdd('Pay 10 nov', []), 'Inbox').rest).toEqual(['Wednesday 10 Nov 2027']);
    expect(previewParts(parseQuickAdd('Pay 24 dec', []), 'Inbox').rest).toEqual(['Thursday 24 Dec']);
  });
});

describe('commitChips with a list of several words', () => {
  const lists = [{ id: 'q1', name: 'Q1 roadmap' }];
  it('waits for the second word, then makes one chip', () => {
    expect(commitChips({ chips: [], value: 'Plan #Q1 ' }, lists)).toEqual({ chips: [], value: 'Plan #Q1 ' });
    const next = commitChips({ chips: [], value: 'Plan #Q1 roadmap ' }, lists);
    expect(next.chips.map((c) => c.raw)).toEqual(['#Q1 roadmap']);
    expect(next.value).toBe('Plan ');
  });
});
