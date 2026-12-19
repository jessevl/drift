/**
 * @file taskMenu.test.tsx
 * @description Tests the task context menu model: the quick row (Done, Today, Tomorrow, Copy), priority choices with the current one checked, and Delete last and destructive.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useTasksStore } from '@/stores/tasksStore';
import type { Task } from './types';
import { taskMenuEntries } from './useTaskContextMenu';

const task = (id: string, over: Partial<Task> = {}): Task => ({ id, list: 'l', title: id, completed: false, ...over });

describe('taskMenuEntries', () => {
  const patchTasks = vi.fn();
  const toggleComplete = vi.fn();
  const deleteTask = vi.fn();

  beforeEach(() => {
    useTasksStore.setState({ tasksById: { a: task('a', { priority: 'High' }), b: task('b') }, patchTasks, toggleComplete, deleteTask } as never);
  });
  afterEach(() => vi.clearAllMocks());

  it('leads with the quick row and ends with Delete', () => {
    const entries = taskMenuEntries(['a']);
    expect(entries.filter((e) => e.quick).map((e) => e.id)).toEqual(['complete', 'today', 'tomorrow', 'duplicate']);
    expect(entries[entries.length - 1]).toMatchObject({ id: 'delete', danger: true });
  });

  it('checks the current priority and clears it when picked again', () => {
    const entries = taskMenuEntries(['a']);
    expect(entries.find((e) => e.id === 'priority-high')?.checked).toBe(true);
    expect(entries.find((e) => e.id === 'priority-low')?.checked).toBe(false);
    entries.find((e) => e.id === 'priority-high')?.onSelect();
    expect(patchTasks).toHaveBeenCalledWith(['a'], { priority: undefined }, expect.any(String));
    entries.find((e) => e.id === 'priority-low')?.onSelect();
    expect(patchTasks).toHaveBeenCalledWith(['a'], { priority: 'Low' }, expect.any(String));
  });

  it('says so for a selection and leaves out Copy', () => {
    const entries = taskMenuEntries(['a', 'b']);
    expect(entries.find((e) => e.id === 'priority-low')?.heading).toBe('Priority · 2 tasks');
    expect(entries.find((e) => e.id === 'duplicate')).toBeUndefined();
    expect(entries.find((e) => e.id === 'delete')?.label).toBe('Delete 2 tasks');
  });

  it('offers Due, Tag and Assignee for a selection, with hints', () => {
    const entries = taskMenuEntries(['a', 'b']);
    expect(entries.map((e) => e.id)).toEqual(expect.arrayContaining(['next-week', 'pick-date', 'tag', 'assignee']));
    expect(entries.find((e) => e.id === 'today')?.hint).toBe('T');
    expect(taskMenuEntries(['a']).find((e) => e.id === 'tag')).toBeUndefined();
  });

  it('completes through the store', () => {
    taskMenuEntries(['b']).find((e) => e.id === 'complete')?.onSelect();
    expect(toggleComplete).toHaveBeenCalledWith('b');
  });
});
