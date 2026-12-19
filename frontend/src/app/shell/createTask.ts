/**
 * @file createTask.ts
 * @description Makes a task with a typed title in the Inbox (the default list) and returns what a link to it needs. Shared by the palette's "Create task “q”" and the `@` mention menu, so a task made from either lands in the same place.
 * Based on planneer@a73f6b2:frontend/src/components/common/CommandPalette.tsx (the "Create task" entry)
 *
 * Used by: the command palette, ItemPicker.
 */
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { useTasksStore } from '@/stores/tasksStore';
import { systemFolder } from './createActions';

/** What a link to a task shows: its title and the list it is in. */
export interface CreatedTask {
  id: string;
  title: string;
  list: string;
  listName: string;
  completed: boolean;
}

/** Creates the task in the Inbox. Rejects when the Inbox is not on this device yet or the task could not be saved. */
export async function createInboxTask(title: string): Promise<CreatedTask> {
  const inbox = systemFolder(selectSnapshot(useItemsStore.getState()), 'inbox');
  if (!inbox) throw new Error('Your task lists are still loading. Try again in a moment.');
  const id = await useTasksStore.getState().addTask({ list: inbox.id, title });
  if (!id) throw new Error('Could not create the task');
  return { id, title: title.trim(), list: inbox.id, listName: inbox.name.replace(/\.dtasks$/, ''), completed: false };
}
