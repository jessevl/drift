/**
 * @file taskRecordsApi.ts
 * @description Record calls for the `tasks` collection that the sync engine needs: full and delta listings, create,
 * update, delete and the realtime subscription.
 *
 * Tasks are synced fully, completed ones included.
 * Used by: the sync engine.
 */
import { pb, safeFilter } from './client';

/** A task record. `list` is the id of the `.dtasks` item it belongs to. */
export interface TaskRecord {
  id: string;
  workspace: string;
  list: string;
  title: string;
  description?: string;
  dueDate?: string;
  /** Minutes after midnight on `dueDate`; null for no time of day. */
  dueTime?: number | null;
  /** Planned length in minutes; 0 for none. */
  durationMinutes?: number;
  priority?: 'Low' | 'Medium' | 'High' | '';
  sectionId?: string;
  completed: boolean;
  completedAt?: string;
  subtasks?: unknown;
  recurrence?: unknown;
  copySubtasksOnRecur?: boolean;
  order?: number;
  tag?: string;
  linkedItems?: unknown;
  assignee?: string;
  createdBy?: string;
  created?: string;
  updated?: string;
}

const PAGE_SIZE = 200;

function toTask(record: Record<string, unknown>): TaskRecord {
  const task = { ...record };
  delete task.collectionId;
  delete task.collectionName;
  delete task.expand;
  return task as unknown as TaskRecord;
}

/** Every task of the workspace. */
export async function fetchTasks(workspace: string): Promise<TaskRecord[]> {
  const records = await pb.collection('tasks').getFullList({
    batch: PAGE_SIZE,
    filter: safeFilter('workspace = {:workspace}', { workspace }),
  });
  return records.map(toTask);
}

/** Tasks changed at or after a timestamp (inclusive, so none is missed at the boundary). */
export async function fetchTasksSince(workspace: string, since: string): Promise<TaskRecord[]> {
  const records = await pb.collection('tasks').getFullList({
    batch: PAGE_SIZE,
    filter: safeFilter('workspace = {:workspace} && updated >= {:since}', { workspace, since }),
  });
  return records.map(toTask);
}

/** The ids of every task of the workspace, to purge local copies that no longer exist. */
export async function fetchTaskIds(workspace: string): Promise<string[]> {
  const records = await pb.collection('tasks').getFullList({
    batch: 500,
    filter: safeFilter('workspace = {:workspace}', { workspace }),
    fields: 'id',
  });
  return records.map((r) => r.id);
}

/** One task, or null when it does not exist. */
export async function fetchTask(id: string): Promise<TaskRecord | null> {
  try {
    return toTask(await pb.collection('tasks').getOne(id));
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'status' in err && err.status === 404) return null;
    throw err;
  }
}

export async function createTask(data: TaskRecord): Promise<TaskRecord> {
  return toTask(await pb.collection('tasks').create(data));
}

export async function updateTask(id: string, data: Partial<TaskRecord>): Promise<TaskRecord> {
  return toTask(await pb.collection('tasks').update(id, data));
}

export async function deleteTask(id: string): Promise<void> {
  await pb.collection('tasks').delete(id);
}

/**
 * Subscribes to task changes (`tasks/*`). `onReady` hears once the server confirmed the subscription (true) or it failed
 * (false); changes made before that are not announced. Returns the unsubscribe function.
 */
export function subscribeToTasks(
  callback: (action: 'create' | 'update' | 'delete', task: TaskRecord) => void,
  onReady?: (confirmed: boolean) => void,
): () => void {
  const unsubscribe = pb.collection('tasks').subscribe<Record<string, unknown>>('*', (e) => {
    callback(e.action as 'create' | 'update' | 'delete', toTask(e.record));
  });
  if (onReady) unsubscribe.then(() => onReady(true), () => onReady(false));
  return () => {
    void unsubscribe.then((fn) => fn()).catch(() => undefined);
  };
}
