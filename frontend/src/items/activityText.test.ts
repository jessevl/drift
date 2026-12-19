/**
 * @file activityText.test.ts
 * @description Tests the sentences for activity entries: single actions, combined bursts with their kind in the plural, and the destination of moves.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { ActivityData } from '@/api/homeApi';
import { describeActivity } from './activityText';

const data = (overrides: Partial<ActivityData> = {}): ActivityData => ({ name: 'Plan.dpage', type: 'page', parent: '', count: 1, names: ['Plan.dpage'], last: '', ...overrides });

describe('describeActivity', () => {
  it('describes a single action', () => {
    expect(describeActivity({ action: 'created', data: data() })).toBe('created Plan');
    expect(describeActivity({ action: 'renamed', data: data({ from: 'Draft' }) })).toBe('renamed Draft to Plan');
    expect(describeActivity({ action: 'moved', data: data({ to: 'Archive' }) })).toBe('moved Plan to Archive');
    expect(describeActivity({ action: 'deleted', data: data() })).toBe('moved Plan to the trash');
    expect(describeActivity({ action: 'restored', data: data() })).toBe('restored Plan');
  });

  it('describes an editing session and a restore of a page version', () => {
    expect(describeActivity({ action: 'edited', data: data({ edits: 12 }) })).toBe('edited Plan');
    expect(describeActivity({ action: 'restored', data: data({ version: 'Before review' }) })).toBe('restored Plan to “Before review”');
    expect(describeActivity({ action: 'restored', data: data({ version: '2026-10-12 14:02:00.000Z' }) })).toMatch(/^restored Plan to the version from 12 Oct, \d\d:\d\d$/);
    // Rows logged before restores of one page stayed one row: several restores of the same page read as one.
    expect(describeActivity({ action: 'restored', data: data({ version: 'Before review', count: 3, names: ['Plan.dpage', 'Plan.dpage', 'Plan.dpage'] }) }, 'The slow web (essay)')).toBe('restored an earlier version of Plan');
  });

  it('combines a burst into a count of its kind', () => {
    expect(describeActivity({ action: 'created', data: data({ count: 12, type: 'file' }) }, 'Site photos')).toBe('added 12 files to Site photos');
    expect(describeActivity({ action: 'created', data: data({ count: 3, type: 'tasks' }) })).toBe('added 3 task lists');
    expect(describeActivity({ action: 'created', data: data({ count: 4, type: '' }) })).toBe('added 4 items');
    expect(describeActivity({ action: 'moved', data: data({ count: 2, type: 'folder', to: 'Archive' }) })).toBe('moved 2 folders to Archive');
    expect(describeActivity({ action: 'deleted', data: data({ count: 5, type: 'page' }) })).toBe('deleted 5 pages');
  });

  it('copes with an entry that lost its data', () => {
    expect(describeActivity({ action: 'created', data: null })).toBe('created an item');
  });

  it('describes task rows, with the list in the feed and the count of merged changes', () => {
    const task = (overrides: Partial<ActivityData> = {}): ActivityData => ({ count: 1, task: 't1', title: 'Milk', steps: ['task_created'], ...overrides });
    expect(describeActivity({ action: 'task_created', data: task() })).toBe('added the task “Milk”');
    expect(describeActivity({ action: 'task_completed', data: task() }, 'Groceries')).toBe('completed “Milk” in Groceries');
    expect(describeActivity({ action: 'task_reopened', data: task() })).toBe('reopened “Milk”');
    expect(describeActivity({ action: 'task_moved', data: task({ to: 'Doing' }) })).toBe('moved “Milk” to Doing');
    expect(describeActivity({ action: 'task_due', data: task({ to: '2026-11-02' }) })).toBe('set “Milk” due Mon 2 Nov');
    expect(describeActivity({ action: 'task_due', data: task({ to: '2026-11-02 14:30' }) })).toBe('set “Milk” due Mon 2 Nov, 14:30');
    expect(describeActivity({ action: 'task_due', data: task() })).toBe('cleared the due date of “Milk”');
    expect(describeActivity({ action: 'task_assigned', data: task({ to: 'Mila' }) })).toBe('assigned “Milk” to Mila');
    expect(describeActivity({ action: 'task_assigned', data: task() })).toBe('unassigned “Milk”');
  });

  it('names a priority change in the same sentence', () => {
    const task = (overrides: Partial<ActivityData> = {}): ActivityData => ({ count: 1, task: 't1', title: 'Review probe A', steps: ['task_priority'], ...overrides });
    expect(describeActivity({ action: 'task_priority', data: task({ to: 'Medium', tos: { task_priority: 'Medium' } }) })).toBe('set the priority of “Review probe A” to medium');
    expect(describeActivity({ action: 'task_priority', data: task({ to: '', tos: { task_priority: '' } }) })).toBe('cleared the priority of “Review probe A”');
    expect(describeActivity({ action: 'task_priority', data: task({ steps: ['task_created', 'task_completed', 'task_reopened', 'task_priority'], to: 'Medium', tos: { task_priority: 'Medium' } }) })).toBe('added, completed and reopened “Review probe A”, then set the priority to medium');
    expect(describeActivity({ action: 'task_priority', data: task({ steps: ['task_reopened', 'task_due', 'task_priority'], to: 'High', tos: { task_due: '2026-12-12', task_priority: 'High' } }) })).toBe('reopened “Review probe A”, then set due Sat 12 Dec and set the priority to high');
  });

  it('names every change merged into a task row, in order, and stays short when there are many', () => {
    const task = (overrides: Partial<ActivityData> = {}): ActivityData => ({ count: 1, task: 't1', title: 'Milk', steps: ['task_created'], ...overrides });
    expect(describeActivity({ action: 'task_deleted', data: task({ steps: ['task_created', 'task_completed', 'task_deleted'] }) })).toBe('added, completed and deleted “Milk”');
    expect(describeActivity({ action: 'task_reopened', data: task({ steps: ['task_completed', 'task_reopened'] }) }, 'Garden')).toBe('completed and reopened “Milk” in Garden');
    expect(describeActivity({ action: 'task_reopened', data: task({ steps: ['task_created', 'task_completed', 'task_reopened'] }) }, 'Garden')).toBe('added, completed and reopened “Milk” in Garden');
    // A change with a value says it: the value of each step is kept, the last one is also `to`.
    expect(describeActivity({ action: 'task_due', data: task({ steps: ['task_reopened', 'task_due'], to: '2026-12-18', tos: { task_due: '2026-12-18' } }) })).toBe('reopened “Milk”, then set due Fri 18 Dec');
    expect(describeActivity({ action: 'task_assigned', data: task({ steps: ['task_created', 'task_due', 'task_assigned'], to: 'Sam', tos: { task_due: '2026-12-18', task_assigned: 'Sam' } }) }, 'Groceries')).toBe('added “Milk” in Groceries, then set due Fri 18 Dec and assigned to Sam');
    expect(describeActivity({ action: 'task_moved', data: task({ steps: ['task_due', 'task_moved'], to: 'Doing', tos: { task_due: '', task_moved: 'Doing' } }) })).toBe('cleared the due date of “Milk”, then moved to Doing');
    // An older row has no values for its earlier steps: the change is named without one.
    expect(describeActivity({ action: 'task_completed', data: task({ steps: ['task_due', 'task_assigned', 'task_completed'] }) })).toBe('changed the due date of “Milk”, then changed who it is for and completed');
    // Many changes: two are named after the first, the rest are counted.
    expect(describeActivity({ action: 'task_deleted', data: task({ steps: ['task_due', 'task_moved', 'task_assigned', 'task_completed', 'task_deleted'], tos: { task_due: '2026-12-18', task_moved: 'Doing', task_assigned: 'Sam' } }) })).toBe('set “Milk” due Fri 18 Dec, then moved to Doing, assigned to Sam and 2 more changes');
  });
});
