/**
 * @file viewConfig.test.ts
 * @description Tests how stored task view settings are read: unknown modes (a table, the name kanban) map to the nearest one.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { ASSIGNEE_ME, DEFAULT_TASK_FILTER_OPTIONS, LANDING_DEFAULTS, filterToDefaults, readTaskListSettings } from './viewConfig';

describe('readTaskListSettings', () => {
  it('reads the table as a list and the kanban as a board', () => {
    expect(readTaskListSettings({ mode: 'table' }).mode).toBe('list');
    expect(readTaskListSettings({ mode: 'kanban' }).mode).toBe('board');
    expect(readTaskListSettings({ mode: 'agenda' }).mode).toBe('agenda');
  });

  it('maps the table of a saved view too', () => {
    const settings = readTaskListSettings({ savedViews: [{ id: 'a', name: 'Everything', view: { mode: 'table' } }] });
    expect(settings.savedViews?.[0]?.view.mode).toBe('list');
  });

  it('has no table default any more: all tasks starts as a list', () => {
    expect(LANDING_DEFAULTS.all.mode).toBe('list');
    expect(LANDING_DEFAULTS.today.mode).toBe('agenda');
  });
});

describe('filterToDefaults', () => {
  it('gives a task made under an assignee filter that person, so it stays visible', () => {
    expect(filterToDefaults({ ...DEFAULT_TASK_FILTER_OPTIONS, assignees: [ASSIGNEE_ME] }, '2026-12-10', 'u1').assignee).toBe('u1');
    expect(filterToDefaults({ ...DEFAULT_TASK_FILTER_OPTIONS, assignees: ['u2'] }, '2026-12-10', 'u1').assignee).toBe('u2');
  });
  it('gives nothing when two people are filtered', () => {
    expect(filterToDefaults({ ...DEFAULT_TASK_FILTER_OPTIONS, assignees: ['u2', 'u3'] }, '2026-12-10', 'u1').assignee).toBeUndefined();
  });
});
