/**
 * @file taskSavedViewsStore.test.ts
 * @description Tests the saved landing views: saving, renaming, editing, deleting with Undo, and reading stored data defensively.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LANDING_DEFAULTS } from '@/features/tasks/viewConfig';

vi.mock('@/api/userPrefsApi', () => ({ fetchUserPref: vi.fn(async () => null), saveUserPref: vi.fn(async () => undefined) }));

import { fetchUserPref, saveUserPref } from '@/api/userPrefsApi';
import { readSavedLandingViews, startingViews, useTaskSavedViewsStore } from './taskSavedViewsStore';

const view = { ...LANDING_DEFAULTS.all, filters: { priorities: [], tags: ['work'], assignees: ['u1'], dueDateFilter: 'this_week' as const } };

beforeEach(() => useTaskSavedViewsStore.setState({ views: [], dirty: false }));

describe('task saved views', () => {
  it('saves, renames, edits and deletes with a way back', () => {
    const s = useTaskSavedViewsStore.getState();
    const a = s.add('Work this week', 'all', view);
    s.add('Other', 'inbox', LANDING_DEFAULTS.inbox);
    s.rename(a.id, 'Work week');
    s.update(a.id, { groupBy: 'priority' });
    expect(useTaskSavedViewsStore.getState().views[0]).toMatchObject({ name: 'Work week', view: { groupBy: 'priority', filters: view.filters } });
    useTaskSavedViewsStore.getState().remove(a.id);
    expect(useTaskSavedViewsStore.getState().views.map((v) => v.name)).toEqual(['Other']);
    useTaskSavedViewsStore.getState().restore(a, 0);
    expect(useTaskSavedViewsStore.getState().views.map((v) => v.name)).toEqual(['Work this week', 'Other']);
  });

  it('reads stored data field by field', () => {
    const read = readSavedLandingViews([{ id: 'sv_1', name: 'A', base: 'nope', view: { filters: { assignees: ['u1', 4], dueDateFilter: 'next_7' } } }, { name: 'no id' }, 7]);
    expect(read).toHaveLength(1);
    expect(read[0]).toMatchObject({ id: 'sv_1', base: 'all', view: { filters: { assignees: ['u1'], dueDateFilter: 'next_7' } } });
    expect(readSavedLandingViews('x')).toEqual([]);
  });
});

describe('starting views', () => {
  const prefs = (map: Record<string, unknown>) => vi.mocked(fetchUserPref).mockImplementation(async (k: string) => (k in map ? map[k] : null) as never);

  it('are "Due this week" and "Waiting on me", the latter by the me token', () => {
    const [due, waiting] = startingViews();
    expect(due).toMatchObject({ id: 'start-due-this-week', name: 'Due this week', view: { filters: { dueDateFilter: 'this_week' } } });
    expect(waiting).toMatchObject({ id: 'start-waiting-on-me', name: 'Waiting on me', view: { filters: { assignees: ['me'] } } });
  });

  it('are put first once, keeping existing views', async () => {
    prefs({ taskViews: [{ id: 'sv_1', name: 'Mine', base: 'all', view: LANDING_DEFAULTS.all }] });
    useTaskSavedViewsStore.setState({ views: [] });
    await useTaskSavedViewsStore.getState().load();
    expect(useTaskSavedViewsStore.getState().views.map((v) => v.id)).toEqual(['start-due-this-week', 'start-waiting-on-me', 'sv_1']);
    expect(saveUserPref).toHaveBeenCalledWith('taskViewsSeeded', 1);
  });

  it('stay removed once seeded', async () => {
    prefs({ taskViews: [], taskViewsSeeded: 1 });
    useTaskSavedViewsStore.setState({ views: [] });
    await useTaskSavedViewsStore.getState().load();
    expect(useTaskSavedViewsStore.getState().views).toEqual([]);
  });
});

describe('saving right before a reload', () => {
  it('flushes a waiting write at once (what pagehide and visibilitychange call)', () => {
    vi.mocked(saveUserPref).mockClear();
    useTaskSavedViewsStore.setState({ views: [], dirty: false });
    useTaskSavedViewsStore.getState().add('Quick', 'all', LANDING_DEFAULTS.all);
    expect(useTaskSavedViewsStore.getState().dirty).toBe(true);
    useTaskSavedViewsStore.getState().flush();
    expect(saveUserPref).toHaveBeenCalledWith('taskViews', [expect.objectContaining({ name: 'Quick' })]);
  });

  it('keeps a view saved just before a reload when the server copy is stale', async () => {
    vi.mocked(saveUserPref).mockClear();
    // The device copy has the new view and is marked unsent; the server still has the old list.
    useTaskSavedViewsStore.setState({ views: readSavedLandingViews([{ id: 'sv_new', name: 'New', base: 'all', view: LANDING_DEFAULTS.all }]), dirty: true });
    vi.mocked(fetchUserPref).mockImplementation(async (k: string) => (k === 'taskViews' ? [] : k === 'taskViewsSeeded' ? 1 : null) as never);
    await useTaskSavedViewsStore.getState().load();
    expect(useTaskSavedViewsStore.getState().views.map((v) => v.id)).toEqual(['sv_new']);
    expect(useTaskSavedViewsStore.getState().dirty).toBe(true);
  });

  it('sends the seeded views before it sets the seeded flag', async () => {
    const calls: string[] = [];
    vi.mocked(saveUserPref).mockImplementation(async (k: string) => void calls.push(k));
    vi.mocked(fetchUserPref).mockImplementation(async () => null as never);
    useTaskSavedViewsStore.setState({ views: [], dirty: false });
    await useTaskSavedViewsStore.getState().load();
    expect(calls).toEqual(['taskViews', 'taskViewsSeeded']);
    expect(useTaskSavedViewsStore.getState().dirty).toBe(false);
  });
});
