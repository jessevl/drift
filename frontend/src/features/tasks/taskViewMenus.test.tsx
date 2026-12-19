/**
 * @file taskViewMenus.test.tsx
 * @description Tests the order of the Filter menu: the due date comes first, so "This week" is in view without scrolling past a long list of tags.
 * Used by: Vitest.
 */
import { describe, expect, it, vi } from 'vitest';
import { filterEntries } from './taskViewMenus';
import { DEFAULT_TASK_FILTER_OPTIONS, type TaskView } from './viewConfig';

const view: TaskView = { mode: 'list', groupBy: 'none', showCompleted: false, sortBy: 'date', sortDirection: 'asc', filters: DEFAULT_TASK_FILTER_OPTIONS };

describe('filterEntries', () => {
  it('starts with the due date, then priority, then tags', () => {
    const ids = filterEntries(view, ['home', 'work'], vi.fn()).map((e) => e.id);
    expect(ids[0]).toBe('due-all');
    expect(ids.indexOf('due-this_week')).toBeLessThan(ids.indexOf('priority-High'));
    expect(ids.indexOf('priority-High')).toBeLessThan(ids.indexOf('tag-home'));
    expect(ids[ids.length - 1]).toBe('completed');
  });
});
