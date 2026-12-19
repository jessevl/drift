/**
 * @file parseQuickAdd.test.ts
 * @description Tests reading a quick-add line: dates (bare words, phrases, @ and ISO), priorities, tags, and #name as a list or, failing that, a tag.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseQuickAdd } from './parseQuickAdd';

// 2026-10-09 is a Friday.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-09T12:00:00'));
});
afterEach(() => vi.useRealTimers());

const lists = [
  { id: 'reno', name: 'Renovation plan' },
  { id: 'work', name: 'Work' },
];

describe('parseQuickAdd', () => {
  it('reads a bare weekday and a #tag', () => {
    expect(parseQuickAdd('Order skirting boards Friday #renovation', [])).toEqual({
      title: 'Order skirting boards',
      dueDate: '2026-10-16',
      tags: ['renovation'],
    });
  });

  it('takes #name as the list when one starts with it', () => {
    expect(parseQuickAdd('Order skirting boards #renovation', lists)).toEqual({ title: 'Order skirting boards', tags: [], list: 'reno' });
    expect(parseQuickAdd('Plan #wo', lists).list).toBe('work');
    expect(parseQuickAdd('Plan #renovation-plan', lists).list).toBe('reno');
  });

  it('reads dates: today, tomorrow, @words, phrases and ISO dates', () => {
    expect(parseQuickAdd('Pay rent today', []).dueDate).toBe('2026-10-09');
    expect(parseQuickAdd('Pay rent tomorrow', []).dueDate).toBe('2026-10-10');
    expect(parseQuickAdd('Pay rent @tomorrow', []).dueDate).toBe('2026-10-10');
    expect(parseQuickAdd('Pay rent @next week', []).dueDate).toBe('2026-10-12');
    expect(parseQuickAdd('Pay rent next month', []).dueDate).toBe('2026-11-09');
    expect(parseQuickAdd('Pay rent next weekend', []).dueDate).toBe('2026-10-10');
    expect(parseQuickAdd('Pay rent 2026-12-01', []).dueDate).toBe('2026-12-01');
    expect(parseQuickAdd('Pay rent @2026-12-01', []).dueDate).toBe('2026-12-01');
  });

  it('keeps the first date and removes only the date words', () => {
    const parsed = parseQuickAdd('Call mum tomorrow or friday', []);
    expect(parsed.dueDate).toBe('2026-10-10');
    expect(parsed.title).toBe('Call mum or friday');
  });

  it('does not take a date out of a longer word', () => {
    expect(parseQuickAdd("Prepare Friday's meeting", []).dueDate).toBeUndefined();
    expect(parseQuickAdd("Prepare Friday's meeting", []).title).toBe("Prepare Friday's meeting");
  });

  it('reads priorities', () => {
    expect(parseQuickAdd('Fix leak !1', []).priority).toBe('High');
    expect(parseQuickAdd('Fix leak !2', []).priority).toBe('Medium');
    expect(parseQuickAdd('Fix leak !low', []).priority).toBe('Low');
    expect(parseQuickAdd('Fix leak !x', []).title).toBe('Fix leak !x');
  });

  it('reads +tags, lower-cased and without repeats', () => {
    expect(parseQuickAdd('Fix leak +Urgent +urgent +home', []).tags).toEqual(['urgent', 'home']);
  });

  it('uses the whole line as the title when it is only tokens', () => {
    expect(parseQuickAdd('friday', []).title).toBe('friday');
    expect(parseQuickAdd('friday', []).dueDate).toBe('2026-10-16');
  });

  it('reads a time of day next to a date, with or without "at"', () => {
    expect(parseQuickAdd('Order skirting boards fri 10:00', [])).toEqual({ title: 'Order skirting boards', dueDate: '2026-10-16', dueTime: 600, tags: [] });
    expect(parseQuickAdd('Call plumber tomorrow 3pm', [])).toMatchObject({ title: 'Call plumber', dueDate: '2026-10-10', dueTime: 15 * 60 });
    expect(parseQuickAdd('Meet Mila at 9:30am', [])).toMatchObject({ title: 'Meet Mila', dueTime: 570 });
    expect(parseQuickAdd('Stand-up @8:45', []).dueTime).toBe(525);
  });

  it('reads a length after "for"', () => {
    expect(parseQuickAdd('Write report 10:00 for 1h30m', [])).toMatchObject({ title: 'Write report', dueTime: 600, durationMinutes: 90 });
    expect(parseQuickAdd('Stretch for 15m', [])).toMatchObject({ title: 'Stretch', durationMinutes: 15 });
    // A length is also read as a word of its own ("Wait 30m for the plumber" is 30 minutes of waiting).
    expect(parseQuickAdd('Wait 30m for the plumber', []).durationMinutes).toBe(30);
    expect(parseQuickAdd('Wait 30m for the plumber', []).title).toBe('Wait for the plumber');
  });

  it('keeps the first time and leaves numbers that are not times in the title', () => {
    const parsed = parseQuickAdd('Chapter 10 at 9am or 10am', []);
    expect(parsed.dueTime).toBe(540);
    expect(parsed.title).toBe('Chapter 10 or 10am');
    expect(parseQuickAdd('Buy 12 eggs', []).dueTime).toBeUndefined();
  });

  it('leaves a plain title alone', () => {
    expect(parseQuickAdd('  Buy milk  ', lists)).toEqual({ title: 'Buy milk', tags: [] });
  });

  it('reads "every tue" as a weekly repeat starting on the next Tuesday', () => {
    const parsed = parseQuickAdd('Bins out every tue', []);
    expect(parsed.title).toBe('Bins out');
    expect(parsed.dueDate).toBe('2026-10-13');
    expect(parsed.recurrence).toMatchObject({ type: 'weekly', interval: 1, weekDays: [2], anchorDate: '2026-10-13', endType: 'never' });
  });

  it('reads every day, week, month and weekday; the first day is today unless a day is typed', () => {
    expect(parseQuickAdd('Water plants every day', []).recurrence).toMatchObject({ type: 'daily', anchorDate: '2026-10-09' });
    expect(parseQuickAdd('Review every week', []).recurrence).toMatchObject({ type: 'weekly', anchorDate: '2026-10-09' });
    expect(parseQuickAdd('Pay rent every month', []).recurrence).toMatchObject({ type: 'monthly', monthlyType: 'dayOfMonth' });
    expect(parseQuickAdd('Standup every weekday', []).recurrence).toMatchObject({ type: 'weekly', weekDays: [1, 2, 3, 4, 5] });
    expect(parseQuickAdd('Standup every weekday', []).dueDate).toBe('2026-10-09');
    const typed = parseQuickAdd('Call mum every sunday tomorrow', []);
    expect(typed.dueDate).toBe('2026-10-10');
    expect(typed.recurrence?.anchorDate).toBe('2026-10-10');
  });

  it('leaves "every" alone when no repeat follows', () => {
    expect(parseQuickAdd('Fix every window', []).recurrence).toBeUndefined();
    expect(parseQuickAdd('Fix every window', []).title).toBe('Fix every window');
  });

  describe('people and sections', () => {
    const members = [
      { id: 'u-sam', name: 'Sam Vlug' },
      { id: 'u-demo', name: 'Demo' },
    ];
    const sections = [
      { id: 's-err', name: 'Errands', list: 'work' },
      { id: 's-oth', name: 'Other', list: 'reno' },
    ];
    const extra = { members, sections, defaultList: 'work' };

    it('reads @name as the assignee when it is no date, and keeps dates as dates', () => {
      expect(parseQuickAdd('Call plumber @sam', lists, extra)).toMatchObject({ title: 'Call plumber', assignee: 'u-sam' });
      expect(parseQuickAdd('Call plumber @tomorrow @sam', lists, extra)).toMatchObject({ dueDate: '2026-10-10', assignee: 'u-sam' });
      expect(parseQuickAdd('Call @nobody', lists, extra)).toMatchObject({ title: 'Call @nobody' });
      expect(parseQuickAdd('Call @sam', lists).assignee).toBeUndefined();
    });

    it('reads /name as a section of the list the line lands in', () => {
      expect(parseQuickAdd('Milk /err', lists, extra)).toMatchObject({ title: 'Milk', sectionId: 's-err' });
      // A #list in the line decides whose sections count.
      expect(parseQuickAdd('Milk /err #renovation-plan', lists, extra).sectionId).toBeUndefined();
      expect(parseQuickAdd('Milk #renovation-plan /oth', lists, extra)).toMatchObject({ list: 'reno', sectionId: 's-oth' });
      expect(parseQuickAdd('Open /usr/bin', lists, extra).title).toBe('Open /usr/bin');
    });
  });
});

describe('lists with several words', () => {
  const lists = [{ id: 'q1', name: 'Q1 roadmap' }, { id: 'q', name: 'Q1' }, { id: 'h', name: 'Home' }];
  it('takes the longest run of words that is a list name', () => {
    const p = parseQuickAdd('Plan launch #Q1 roadmap friday', lists);
    expect(p.list).toBe('q1');
    expect(p.title).toBe('Plan launch');
  });
  it('still takes a one-word list when the next word is not part of the name', () => {
    const p = parseQuickAdd('Plan launch #Q1 notes', lists);
    expect(p.list).toBe('q');
    expect(p.title).toBe('Plan launch notes');
  });
});

describe('a length, p1..p4 and "in <list>" as words of their own', () => {
  const garden = [...lists, { id: 'garden', name: 'Garden' }, { id: 'q1', name: 'Q1 roadmap' }];
  it('reads a bare length: 45m, 1h, 1h30, 1h30m, 90 min, 2 hours', () => {
    expect(parseQuickAdd('Write report 45m', []).durationMinutes).toBe(45);
    expect(parseQuickAdd('Write report 45m', []).title).toBe('Write report');
    expect(parseQuickAdd('Write report 1h', []).durationMinutes).toBe(60);
    expect(parseQuickAdd('Write report 1h30', []).durationMinutes).toBe(90);
    expect(parseQuickAdd('Write report 1h30m', []).durationMinutes).toBe(90);
    const spaced = parseQuickAdd('Write report 90 min', []);
    expect(spaced.durationMinutes).toBe(90);
    expect(spaced.title).toBe('Write report');
    expect(parseQuickAdd('Workshop 2 hours', []).durationMinutes).toBe(120);
  });

  it('reads a full line: day, time, length, priority and tag, with a clean title', () => {
    const parsed = parseQuickAdd('Write Q1 report tomorrow 9am 45m !high #planning', []);
    expect(parsed).toMatchObject({ title: 'Write Q1 report', dueDate: '2026-10-10', dueTime: 540, durationMinutes: 45, priority: 'High', tags: ['planning'] });
    expect(parsed.unread).toBeUndefined();
  });

  it('leaves near misses in the title: Q1, 45 on its own, 5 m, a length inside a word', () => {
    for (const line of ['Write Q1 report', 'Room 45 booked', 'Cut 5 m of cable', 'Buy 45mm screws', 'Plan 3 meetings']) {
      const parsed = parseQuickAdd(line, []);
      expect(parsed.durationMinutes, line).toBeUndefined();
      expect(parsed.title, line).toBe(line);
      expect(parsed.unread, line).toBeUndefined();
    }
  });

  it('only the first length is read; a second one stays in the title and is flagged', () => {
    const parsed = parseQuickAdd('Run 30m then 10m', []);
    expect(parsed.durationMinutes).toBe(30);
    expect(parsed.title).toBe('Run then 10m');
    expect(parsed.unread).toEqual(['10m']);
  });

  it('reads p1 (highest) to p3 as High, Medium, Low and p4 as no priority, in any case', () => {
    expect(parseQuickAdd('Call bank p1', []).priority).toBe('High');
    expect(parseQuickAdd('Call bank P2', []).priority).toBe('Medium');
    expect(parseQuickAdd('Call bank p3', []).priority).toBe('Low');
    const none = parseQuickAdd('Call bank p4', []);
    expect(none.priority).toBeUndefined();
    expect(none.title).toBe('Call bank');
    expect(parseQuickAdd('p1 Call bank', []).title).toBe('Call bank');
  });

  it('p-words that are not priorities stay in the title and say so: p5, p10, p1x, and the second priority', () => {
    expect(parseQuickAdd('Call bank p5', [])).toMatchObject({ title: 'Call bank p5', unread: ['p5'] });
    expect(parseQuickAdd('Call bank p10', []).unread).toEqual(['p10']);
    const word = parseQuickAdd('Fix p1x bug', []);
    expect(word.priority).toBeUndefined();
    expect(word.unread).toBeUndefined();
    const twice = parseQuickAdd('Call bank p1 p2', []);
    expect(twice.priority).toBe('High');
    expect(twice.unread).toEqual(['p2']);
  });

  it('an unknown !word or @name is flagged, not dropped', () => {
    expect(parseQuickAdd('Call bank !urgent', [])).toMatchObject({ title: 'Call bank !urgent', unread: ['!urgent'] });
    expect(parseQuickAdd('Call @nobody', []).unread).toEqual(['@nobody']);
    expect(parseQuickAdd('Wow!', []).unread).toBeUndefined();
  });

  it('"in <list>" is a list only when the words are exactly a list name, ignoring case', () => {
    expect(parseQuickAdd('Dig beds in garden', garden)).toMatchObject({ title: 'Dig beds', list: 'garden' });
    expect(parseQuickAdd('Dig beds in Garden', garden).list).toBe('garden');
    expect(parseQuickAdd('Draft in Q1 roadmap', garden)).toMatchObject({ title: 'Draft', list: 'q1' });
  });

  it('"in" with ordinary words or a half-matching name is just words', () => {
    for (const line of ['Run in the morning', 'Stay in Gard', 'Believe in Workshop']) {
      const parsed = parseQuickAdd(line, garden);
      expect(parsed.list, line).toBeUndefined();
    }
    expect(parseQuickAdd('Run in the morning', garden).title).toBe('Run in the morning');
  });

  it('a #list wins over "in <list>"', () => {
    expect(parseQuickAdd('Dig in garden #work', garden).list).toBe('work');
  });
});
