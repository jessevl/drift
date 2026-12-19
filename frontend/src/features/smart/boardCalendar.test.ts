/**
 * @file boardCalendar.test.ts
 * @description The columns of the board and the month grid of the calendar, over items (task list files among them).
 */
import { describe, expect, it } from 'vitest';
import type { SmartRow } from '@/api/smartApi';
import { makeItem } from '@/test-utils/items';
import { boardColumns, calendarDay, monthGrid } from './boardCalendar';

const file = (id: string, updated = '2026-10-14 10:00:00.000Z'): SmartRow => ({ kind: 'item', why: '', item: makeItem({ id, type: 'file', name: `${id}.pdf`, mime: 'application/pdf', updated, created: '2026-10-02 10:00:00.000Z' }) });
const list = (id: string): SmartRow => ({ kind: 'item', why: '', item: makeItem({ id, type: 'tasks', name: `${id}.dtasks`, updated: '2026-10-20 10:00:00.000Z' }) });
const ctx = { byId: {} };

describe('board columns', () => {
  it('uses the kind when the folder has no grouping, and never makes a due column', () => {
    expect(boardColumns([list('chores'), file('f')], 'none', ctx).map((c) => c.label)).toEqual(['Task list', 'PDF']);
    expect(boardColumns([list('chores'), file('f')], 'due', ctx).map((c) => c.label)).toEqual(['Task list', 'PDF']);
  });
});

describe('calendar', () => {
  it('puts an item on the day it changed, or was created', () => {
    expect(calendarDay(file('f'), 'modified')).toBe('2026-10-14');
    expect(calendarDay(file('f'), 'created')).toBe('2026-10-02');
  });

  it('builds the weeks of a month, Monday first, with rows on their days', () => {
    const weeks = monthGrid([list('a'), list('b'), file('f')], 2026, 9, 'modified');
    expect(weeks[0]?.[0]?.day).toBe('2026-09-28');
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks.flat().filter((d) => d.inMonth)).toHaveLength(31);
    const day = weeks.flat().find((d) => d.day === '2026-10-20');
    expect(day?.rows.map((r) => r.item.id)).toEqual(['a', 'b']);
    expect(weeks.flat().find((d) => d.day === '2026-10-14')?.rows).toHaveLength(1);
  });

  it('stops after the last week of the month', () => {
    // February 2026 starts on a Sunday, so with Monday first it spans five weeks, not six.
    expect(monthGrid([], 2026, 1, 'modified')).toHaveLength(5);
  });
});
