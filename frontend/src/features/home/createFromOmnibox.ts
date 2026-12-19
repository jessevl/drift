/**
 * @file createFromOmnibox.ts
 * @description Makes what the omnibox read: a task in its list (the Inbox by default) with its date, priority and tags, or a page, whiteboard, base or folder with the typed name in the folder of its kind. Resolves to the new item, or null for a task (it stays on Home, where the Today card shows it).
 *
 * Used by: HomeOmnibox.
 */
import { DEFAULT_DOCS, systemFolder } from '@/app/shell/createActions';
import type { ItemType } from '@/generated/itemTypes';
import type { Item } from '@/items/types';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { useTasksStore } from '@/stores/tasksStore';
import type { OmniType, ParsedTask } from './omnibox';

const ITEM_OF: Record<Exclude<OmniType, 'task'>, ItemType> = { page: 'page', board: 'whiteboard', base: 'base', folder: 'folder' };
const SYSTEM_OF: Partial<Record<Exclude<OmniType, 'task'>, string>> = { page: 'pages', board: 'whiteboards', base: 'bases' };

export interface OmniCreation {
  type: OmniType;
  title: string;
  task?: ParsedTask;
}

/** Resolves with the Inbox as soon as the items snapshot has it (the sync engine's first load can trail the page by a moment), or undefined after `timeoutMs`. */
function waitForInbox(timeoutMs: number): Promise<Item | undefined> {
  const found = () => systemFolder(selectSnapshot(useItemsStore.getState()), 'inbox');
  const now = found();
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const finish = (item: Item | undefined) => {
      clearTimeout(timer);
      unsubscribe();
      resolve(item);
    };
    const unsubscribe = useItemsStore.subscribe(() => {
      const item = found();
      if (item) finish(item);
    });
    const timer = setTimeout(() => finish(found()), timeoutMs);
  });
}

/** Creates the item; rejects with a readable message when it cannot be made yet. */
export async function createFromOmnibox(creation: OmniCreation): Promise<Item | null> {
  const store = useItemsStore.getState();
  const snapshot = selectSnapshot(store);
  if (creation.type === 'task') {
    const list = creation.task?.list ?? (await waitForInbox(5000))?.id;
    if (!list) throw new Error('Your task lists are still loading. Try again in a moment.');
    const tag = (creation.task?.tags ?? []).join(', ');
    const id = await useTasksStore.getState().addTask({
      list,
      title: creation.title,
      dueDate: creation.task?.dueDate,
      dueTime: creation.task?.dueTime,
      durationMinutes: creation.task?.durationMinutes,
      priority: creation.task?.priority,
      tag: tag || undefined,
    });
    if (!id) throw new Error('Could not create the task');
    return null;
  }
  const type = ITEM_OF[creation.type];
  const system = SYSTEM_OF[creation.type];
  const parent = (system ? systemFolder(snapshot, system)?.id : undefined) ?? '';
  return store.createItem({ type, name: creation.title, parent, doc: DEFAULT_DOCS[type] });
}
