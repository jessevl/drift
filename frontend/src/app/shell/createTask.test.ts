/**
 * @file createTask.test.ts
 * @description Tests creating a task in the Inbox from a typed title: the list it goes to, what comes back for a link, and the failures.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { useTasksStore } from '@/stores/tasksStore';
import { createInboxTask } from './createTask';

const addTask = vi.fn();

beforeEach(() => {
  addTask.mockReset();
  useTasksStore.setState({ addTask });
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 'inbox', type: 'tasks', name: 'Inbox.dtasks', system: 'inbox' })]);
});

describe('createInboxTask', () => {
  it('adds the task to the Inbox and returns what a link needs', async () => {
    addTask.mockResolvedValue('t1');
    await expect(createInboxTask(' Call Ada ')).resolves.toEqual({ id: 't1', title: 'Call Ada', list: 'inbox', listName: 'Inbox', completed: false });
    expect(addTask).toHaveBeenCalledWith({ list: 'inbox', title: ' Call Ada ' });
  });

  it('rejects when the Inbox is not on this device or the task is not saved', async () => {
    addTask.mockResolvedValue('');
    await expect(createInboxTask('x')).rejects.toThrow('Could not create the task');
    useItemsStore.getState().applyBulkLoad([]);
    await expect(createInboxTask('x')).rejects.toThrow('still loading');
  });
});
