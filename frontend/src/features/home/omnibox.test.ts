/**
 * @file omnibox.test.ts
 * @description Tests Home's omnibox phrases: searches, task lines with date, tag, list and priority chips, the other types, and lines that only look like a creation.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { dateChipLabel, parseOmnibox, type OmniContext, type ParsedTask } from './omnibox';

const context: OmniContext = {
  parseTask: (text): ParsedTask => {
    const words = text.split(/\s+/);
    const tags = words.filter((w) => w.startsWith('#')).map((w) => w.slice(1));
    return {
      title: words.filter((w) => !w.startsWith('#') && w !== '!high' && w !== 'fri' && w !== 'at9').join(' '),
      tags: tags.filter((t) => t !== 'plan'),
      ...(tags.includes('plan') ? { list: 'l1' } : {}),
      ...(words.includes('fri') ? { dueDate: '2026-10-23' } : {}),
      ...(words.includes('at9') ? { dueTime: 570, durationMinutes: 90 } : {}),
      ...(words.includes('!high') ? { priority: 'High' as const } : {}),
    };
  },
  listName: (id) => (id === 'l1' ? 'Renovation plan' : undefined),
  today: '2026-10-19',
};

describe('parseOmnibox', () => {
  it('shows a time and a length as one chip', () => {
    const read = parseOmnibox('task Call fri at9', context);
    expect(read.mode === 'create' ? read.chips.map((chip) => chip.label) : []).toEqual(['Task in Inbox', 'Fri 23 Oct', '09:30 · 1h 30m']);
  });

  it('reads plain text as a search', () => {
    expect(parseOmnibox('  floor plan ', context)).toEqual({ mode: 'search', query: 'floor plan' });
    expect(parseOmnibox('', context)).toEqual({ mode: 'search', query: '' });
  });

  it('reads a task line into chips for type, date, tag and priority', () => {
    const result = parseOmnibox('task Call plumber about the leak fri #renovation !high', context);
    expect(result).toMatchObject({ mode: 'create', type: 'task', title: 'Call plumber about the leak' });
    if (result.mode !== 'create') throw new Error('expected a creation');
    expect(result.chips).toEqual([
      { kind: 'type', label: 'Task in Inbox' },
      { kind: 'date', label: 'Fri 23 Oct' },
      { kind: 'tag', label: 'renovation' },
      { kind: 'priority', label: 'High' },
    ]);
  });

  it('names the list a task lands in', () => {
    const result = parseOmnibox('new task Order tiles #plan', context);
    expect(result.mode === 'create' && result.chips[0]).toEqual({ kind: 'type', label: 'Task in Renovation plan' });
  });

  it('creates the other types with their title and where they land', () => {
    expect(parseOmnibox('page Meeting notes', context)).toEqual({ mode: 'create', type: 'page', title: 'Meeting notes', chips: [{ kind: 'type', label: 'Page in Pages' }] });
    expect(parseOmnibox('board Kitchen moodboard', context)).toMatchObject({ type: 'board', title: 'Kitchen moodboard' });
    expect(parseOmnibox('whiteboard Plan', context)).toMatchObject({ type: 'board' });
    expect(parseOmnibox('base Budget tracker', context)).toMatchObject({ type: 'base', chips: [{ label: 'Base in Bases' }] });
    expect(parseOmnibox('folder Receipts', context)).toMatchObject({ type: 'folder', chips: [{ label: 'Folder in Drive' }] });
  });

  it('keeps a lone type word, or a type word inside a phrase, a search', () => {
    expect(parseOmnibox('task', context)).toEqual({ mode: 'search', query: 'task' });
    expect(parseOmnibox('the task list', context)).toEqual({ mode: 'search', query: 'the task list' });
  });
});

describe('dateChipLabel', () => {
  it('says Today and Tomorrow, else the weekday and date', () => {
    expect(dateChipLabel('2026-10-19', '2026-10-19')).toBe('Today');
    expect(dateChipLabel('2026-10-20', '2026-10-19')).toBe('Tomorrow');
    expect(dateChipLabel('2026-10-23', '2026-10-19')).toBe('Fri 23 Oct');
  });
});
