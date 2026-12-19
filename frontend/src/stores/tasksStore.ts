/**
 * @file tasksStore.ts
 * @description The tasks of the open workspace, by id. Changes go through the offline adapter (IndexedDB at once, queued for the server), and the sync engine's events keep the store in line with other devices. Completing a recurring task creates the next one.
 * Ported from planneer@a73f6b2:frontend/src/stores/tasksStore.ts
 *
 * Tasks belong to a `.dtasks` file (`list`), so moving a task to another list is an update of `list`. The
 * views decide what to show (a `.dtasks`
 * file's tasks are filtered by live lists in the selectors). Deleting a task can be undone: undo creates it again. The
 * pure queries are in `./selectors/tasks`.
 * Used by: every task view, the task panel and the Tasks pane counts.
 */
import { useMemo } from 'react';
import dayjs from 'dayjs';
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { toastError, toastSuccess } from '@frameer/components';
import type { TaskRecord } from '@/api/taskRecordsApi';
import { recordUpdates, taskFromRecord, type RecurrencePattern, type Subtask, type Task } from '@/features/tasks/types';
import { SUBTASKS } from '@/lib/config';
import { getNextDueDate } from '@/lib/recurrenceUtils';
import { offlineCreateTask, offlineDeleteTask as deleteOnDevice, offlineUpdateTask, type NewTaskInput } from '@/sync/adapter';
import { syncEngine, type DataChangeEvent, type SyncEvent } from '@/sync/engine';
import { attachToast, clearTaskUndo, groupedToast, registerTaskUndo, replaceTaskUndo, withdrawTaskUndo } from './tasksUndo';
import { useTaskUiStore } from './taskUiStore';
import { useRemoteLeaveStore } from './remoteLeaveStore';
import { prefersReducedMotion } from '@/features/tasks/reducedMotion';

/** What a caller says about a new task: a title and the list it goes to; everything else is optional. */
export type NewTask = Omit<Task, 'id' | 'workspace' | 'created' | 'updated' | 'completed'> & { id?: string; completed?: boolean };

interface TasksState {
  tasksById: Record<string, Task>;
  isLoading: boolean;
  /** The device has been given its tasks at least once (the cache or the server answered, even with none): until then an empty list is not yet "no tasks". */
  loaded: boolean;
  error: string | null;

  /** Replaces every task with the engine's set (a load). */
  applyBulkLoad: (records: TaskRecord[]) => void;
  /** Applies one change from the engine. */
  applyChange: (event: DataChangeEvent<TaskRecord>) => void;
  setLoading: (loading: boolean) => void;
  /** Empties the store (workspace switch, sign-out). */
  reset: () => void;

  /** Creates a task and returns its id ('' when it has no title). */
  addTask: (input: NewTask) => Promise<string>;
  /** Adds several tasks, one after the other, with one toast whose Undo (and Cmd/Ctrl+Z) takes them all back. Returns the ids. */
  addTasks: (inputs: NewTask[]) => Promise<string[]>;
  /** Copies a task with its subtasks (not done), outside any recurrence. Returns the new id, or '' if the source is unknown. */
  duplicateTask: (id: string) => Promise<string>;
  updateTask: (id: string, updates: Partial<Task>) => void;
  /** Takes a task away with no toast of its own (the Undo of a quick add that has its own). */
  discardTask: (id: string) => void;
  /** Deletes a task; the toast offers Undo, which creates it again. */
  deleteTask: (id: string) => void;
  /** Completes or reopens a task. Completing a recurring one creates its next instance. */
  toggleComplete: (id: string) => void;
  /** Gives the tasks an `order` from their position in the array, so they sort that way within a group. */
  setTasksOrder: (orderedIds: string[]) => void;
  /** Moves tasks to another `.dtasks` file (and a section of it); the toast names the task (or the count) and `listName`. */
  moveTasksToList: (ids: string[], list: string, sectionId?: string, listName?: string) => void;

  /** Creates the next instance of a recurring task. Returns its id, or null when the series ended. */
  handleRecurrenceCompletion: (taskId: string) => Promise<string | null>;
  removeRecurrence: (taskId: string) => void;

  addSubtask: (taskId: string, title: string) => string;
  updateSubtask: (taskId: string, subtaskId: string, updates: Partial<Subtask>) => void;
  toggleSubtask: (taskId: string, subtaskId: string) => void;
  deleteSubtask: (taskId: string, subtaskId: string) => void;
  reorderSubtasks: (taskId: string, orderedIds: string[]) => void;

  /** Deletes the completed tasks, of one list or of all; the toast offers Undo. */
  clearCompletedTasks: (list?: string) => void;
  updateTasks: (taskIds: string[], updates: Partial<Task>) => void;
  /** Like `updateTasks`, with one toast (and a Cmd/Ctrl+Z step) that puts every task back. */
  patchTasks: (taskIds: string[], updates: Partial<Task> | ((task: Task) => Partial<Task>), message: string) => void;
  deleteTasks: (taskIds: string[]) => void;
  toggleCompleteTasks: (taskIds: string[]) => void;
}

const initial = { tasksById: {}, isLoading: false, loaded: false, error: null };

/** Spacing between manual positions, so a task can be slotted in without renumbering. */
const ORDER_STEP = 1024;

/** A copy of an object without some keys. */
function omit<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...source };
  for (const key of keys) delete copy[key];
  return copy;
}

/** The fields that belong to the stored record, not to a task's content. */
const RECORD_FIELDS = ['workspace', 'created', 'updated'] as const;

const newSubtaskId = () => `subtask_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

/** Deletes still being written to the device, by task id. An Undo that makes the same task again waits for its delete, or the delete (which reads the stored task first) lands after the create and takes the task away again. */
const pendingDeletes = new Map<string, Promise<unknown>>();

function offlineDeleteTask(id: string): Promise<void> {
  const call = deleteOnDevice(id);
  const settled = call.then(
    () => undefined,
    () => undefined,
  );
  pendingDeletes.set(id, settled);
  void settled.then(() => {
    if (pendingDeletes.get(id) === settled) pendingDeletes.delete(id);
  });
  return call;
}

/** Runs a persistence call and reports a failure with a toast; the store has already changed optimistically. */
function persist(call: Promise<unknown>, failure: string): void {
  call.catch((error: unknown) => toastError(error instanceof Error ? `${failure}: ${error.message}` : failure));
}

// Subtask edits come in bursts, so they are sent after a pause.
const pendingSubtaskSyncs = new Map<string, ReturnType<typeof setTimeout>>();

function scheduleSubtaskSync(taskId: string, getTask: () => Task | undefined): void {
  const existing = pendingSubtaskSyncs.get(taskId);
  if (existing) clearTimeout(existing);
  pendingSubtaskSyncs.set(
    taskId,
    setTimeout(() => {
      pendingSubtaskSyncs.delete(taskId);
      const task = getTask();
      if (task) persist(offlineUpdateTask(taskId, recordUpdates({ subtasks: task.subtasks })), 'Could not save the subtasks');
    }, SUBTASKS.SYNC_DELAY_MS),
  );
}

function cancelSubtaskSyncs(): void {
  for (const timer of pendingSubtaskSyncs.values()) clearTimeout(timer);
  pendingSubtaskSyncs.clear();
}

/**
 * A change that arrives already completing an open task came from elsewhere (a local tick changes the store before its own event
 * comes back): its row leaves the way a local tick's does, struck, then folded. A reopen ends the leave.
 */
function followLeave(before: Task | undefined, after: Task): void {
  const leave = useRemoteLeaveStore.getState();
  if (before && !before.completed && after.completed && !prefersReducedMotion()) leave.leave(after.id);
  else if (!after.completed && leave.byTask[after.id]) leave.drop(after.id);
}

/** The record to create for a task: the fields it has, without sync metadata. */
function toNewRecord(task: NewTask): NewTaskInput {
  const { id, list, title, ...rest } = task;
  const fields = recordUpdates(rest);
  // A new record has no cleared fields; send only what is set.
  const present = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== '' && value !== null && !(Array.isArray(value) && value.length === 0)));
  return { ...(id ? { id } : {}), ...present, list, title };
}

export const useTasksStore = create<TasksState>()(
  devtools(
    (set, get) => ({
      ...initial,

      applyBulkLoad: (records) => {
        const tasksById = Object.fromEntries(records.map((record) => [record.id, taskFromRecord(record)]));
        set({ tasksById, isLoading: false, loaded: true }, false, 'applyBulkLoad');
      },

      applyChange: (event) => {
        // The leave is marked before the task turns completed, so no render draws the list without its row.
        if (event.action !== 'bulk-load' && event.action !== 'delete' && event.record) followLeave(get().tasksById[event.record.id], taskFromRecord(event.record));
        set(
          (state) => {
            if (event.action === 'bulk-load') return state;
            if (event.action === 'delete') {
              const id = event.recordId ?? event.record?.id;
              if (!id || !state.tasksById[id]) return state;
              return { tasksById: omit(state.tasksById, [id]) };
            }
            if (!event.record) return state;
            return { tasksById: { ...state.tasksById, [event.record.id]: taskFromRecord(event.record) } };
          },
          false,
          `applyChange/${event.action}`,
        );
      },

      setLoading: (isLoading) => set(isLoading ? { isLoading } : { isLoading, loaded: true }, false, 'setLoading'),

      reset: () => {
        cancelSubtaskSyncs();
        clearTaskUndo();
        set(initial, false, 'reset');
      },

      addTask: async (input) => {
        if (!input.title.trim()) return '';
        try {
          if (input.id) await pendingDeletes.get(input.id);
          const record = await offlineCreateTask(toNewRecord({ ...input, title: input.title.trim() }));
          set((state) => ({ tasksById: { ...state.tasksById, [record.id]: taskFromRecord(record) } }), false, 'addTask');
          return record.id;
        } catch (error) {
          set({ error: error instanceof Error ? error.message : 'Could not create the task' }, false, 'addTask/error');
          toastError(error instanceof Error ? `Could not create the task: ${error.message}` : 'Could not create the task');
          return '';
        }
      },

      addTasks: async (inputs) => {
        const ids: string[] = [];
        for (const input of inputs) {
          const id = await get().addTask(input);
          if (id) ids.push(id);
        }
        if (ids.length > 0) groupedToast('added', registerTaskUndo(() => void removeQuietly(ids)), (n) => ({ message: n === 1 ? 'Added 1 task' : `${n} tasks added` }), ids.length);
        return ids;
      },

      duplicateTask: async (id) => {
        const source = get().tasksById[id];
        if (!source) return '';
        const copy = omit(source, ['id', 'completed', 'completedAt', 'order', ...RECORD_FIELDS]);
        return get().addTask({
          ...copy,
          title: `${source.title.trim() || 'Untitled task'} (copy)`,
          // The copy owns its checklist items, all open.
          subtasks: source.subtasks?.map((s) => ({ id: newSubtaskId(), title: s.title, completed: false })),
        });
      },

      updateTask: (id, updates) => {
        const task = get().tasksById[id];
        if (!task) return;
        set((state) => ({ tasksById: { ...state.tasksById, [id]: { ...task, ...updates } } }), false, 'updateTask');
        persist(offlineUpdateTask(id, recordUpdates(updates)), 'Could not save the task');
      },

      deleteTask: (id) => {
        const task = get().tasksById[id];
        if (!task) return;
        set(
          (state) => ({ tasksById: omit(state.tasksById, [id]) }),
          false,
          'deleteTask',
        );
        persist(offlineDeleteTask(id), 'Could not delete the task');
        groupedToast('deleted', registerTaskUndo(() => void get().addTask(omit(task, RECORD_FIELDS))), (n) => ({ message: n === 1 ? `Deleted “${task.title || 'Untitled'}”` : `${n} tasks deleted` }));
      },

      toggleComplete: (id) => {
        const before = get().tasksById[id];
        const undo = toggleOne(id);
        const task = get().tasksById[id];
        if (!undo || !task?.completed) return;
        const early = announced.get(id);
        if (early) {
          // The toast went up when the tick started; its Undo now takes the completion back.
          announced.delete(id);
          early.step = undo;
          attachToast(undo, early.holder);
          // Cmd/Ctrl+Z now takes the real completion back, in the announcement's turn (an action made during the tick stays newer);
          // the announcement's step stays only behind the toast's button.
          if (early.announcedStep) replaceTaskUndo(early.announcedStep, undo);
        } else groupedToast('completed', undo, completedSpec(before ?? task));
      },

      handleRecurrenceCompletion: async (taskId) => {
        const task = get().tasksById[taskId];
        if (!task?.recurrence || !task.dueDate) return null;

        const nextDueDate = getNextDueDate(task.dueDate, task.recurrence);
        if (!nextDueDate) {
          // The series ended: the completed task is only history now.
          get().updateTask(taskId, { recurrence: undefined });
          return null;
        }

        const pattern: RecurrencePattern = { ...task.recurrence, completedCount: (task.recurrence.completedCount ?? 0) + 1 };
        const copySubtasks = task.copySubtasksOnRecur !== false && (task.subtasks?.length ?? 0) > 0;
        const nextId = await get().addTask({
          list: task.list,
          title: task.title,
          description: task.description,
          dueDate: nextDueDate,
          dueTime: task.dueTime,
          durationMinutes: task.durationMinutes,
          priority: task.priority,
          sectionId: task.sectionId,
          subtasks: copySubtasks ? task.subtasks?.map((s) => ({ ...s, id: newSubtaskId(), completed: false })) : undefined,
          recurrence: pattern,
          copySubtasksOnRecur: task.copySubtasksOnRecur,
          tag: task.tag,
        });

        // The completed task becomes a plain historical record.
        get().updateTask(taskId, { recurrence: undefined });
        // A panel that is open on it follows the series to the next one.
        if (nextId && useTaskUiStore.getState().selectedTaskId === taskId) useTaskUiStore.getState().selectTask(nextId);
        return nextId || null;
      },

      removeRecurrence: (taskId) => get().updateTask(taskId, { recurrence: undefined }),

      setTasksOrder: (orderedIds) => {
        orderedIds.forEach((id, index) => {
          if (get().tasksById[id]) get().updateTask(id, { order: (index + 1) * ORDER_STEP });
        });
      },

      moveTasksToList: (ids, list, sectionId, listName) => {
        const one = ids.length === 1 && ids[0] !== undefined ? get().tasksById[ids[0]] : undefined;
        const where = listName ? ` to ${listName}` : '';
        // One toast that says what moved and where, with its Undo ("Moved the task").
        patchTasks(ids, { list, sectionId }, one ? `Moved “${one.title || 'Untitled'}”${where}` : `Moved ${ids.length} tasks${where}`);
      },

      addSubtask: (taskId, title) => {
        const task = get().tasksById[taskId];
        if (!task || !title.trim()) return '';
        const subtask: Subtask = { id: newSubtaskId(), title: title.trim(), completed: false };
        set((state) => ({ tasksById: { ...state.tasksById, [taskId]: { ...task, subtasks: [...(task.subtasks ?? []), subtask] } } }), false, 'addSubtask');
        scheduleSubtaskSync(taskId, () => get().tasksById[taskId]);
        return subtask.id;
      },

      updateSubtask: (taskId, subtaskId, updates) => {
        const task = get().tasksById[taskId];
        if (!task?.subtasks) return;
        const subtasks = task.subtasks.map((s) => (s.id === subtaskId ? { ...s, ...updates } : s));
        set((state) => ({ tasksById: { ...state.tasksById, [taskId]: { ...task, subtasks } } }), false, 'updateSubtask');
        scheduleSubtaskSync(taskId, () => get().tasksById[taskId]);
      },

      toggleSubtask: (taskId, subtaskId) => {
        const subtask = get().tasksById[taskId]?.subtasks?.find((s) => s.id === subtaskId);
        if (subtask) get().updateSubtask(taskId, subtaskId, { completed: !subtask.completed });
      },

      deleteSubtask: (taskId, subtaskId) => {
        const task = get().tasksById[taskId];
        if (!task?.subtasks) return;
        const subtasks = task.subtasks.filter((s) => s.id !== subtaskId);
        set((state) => ({ tasksById: { ...state.tasksById, [taskId]: { ...task, subtasks } } }), false, 'deleteSubtask');
        scheduleSubtaskSync(taskId, () => get().tasksById[taskId]);
      },

      reorderSubtasks: (taskId, orderedIds) => {
        const task = get().tasksById[taskId];
        if (!task?.subtasks) return;
        const byId = new Map(task.subtasks.map((s) => [s.id, s]));
        const subtasks = orderedIds.flatMap((id) => byId.get(id) ?? []);
        set((state) => ({ tasksById: { ...state.tasksById, [taskId]: { ...task, subtasks } } }), false, 'reorderSubtasks');
        scheduleSubtaskSync(taskId, () => get().tasksById[taskId]);
      },

      clearCompletedTasks: (list) => {
        const cleared = Object.values(get().tasksById).filter((t) => t.completed && (list === undefined || t.list === list));
        if (cleared.length === 0) return;
        removeMany(cleared.map((t) => t.id), `Cleared ${cleared.length === 1 ? '1 completed task' : `${cleared.length} completed tasks`}`);
      },

      updateTasks: (taskIds, updates) => {
        for (const id of taskIds) get().updateTask(id, updates);
      },

      patchTasks: (taskIds, updates, message) => patchTasks(taskIds, updates, message),

      deleteTasks: (taskIds) => removeMany(taskIds),

      discardTask: (id) => void removeQuietly([id]),

      toggleCompleteTasks: (taskIds) => {
        const undos: Array<() => void> = [];
        for (const id of taskIds) {
          const undo = toggleOne(id);
          if (undo && useTasksStore.getState().tasksById[id]?.completed) undos.push(undo);
        }
        if (undos.length === 0) return;
        // One combined toast (joined with the ones before it); its Undo (and Cmd/Ctrl+Z) takes back every one.
        groupedToast('completed', registerTaskUndo(() => [...undos].reverse().forEach((undo) => undo())), (n) => ({ message: n === 1 ? 'Completed 1 task' : `${n} tasks completed` }), undos.length);
      },
    }),
    { name: 'TasksStore' },
  ),
);

/** Ticks whose "Completed" toast went up at the click, while the row plays its frames; the commit 1.4 s later binds the real undo. */
const announced = new Map<string, { step: (() => void) | null; holder: { id: string }; announcedStep: (() => void) | null }>();

/** What completing a task says: its title and, for a repeating one, the day the next is due ("Completed “Bins” · next Tue 15 Dec"); several in a row count. */
export function completedSpec(task: Pick<Task, 'title' | 'dueDate' | 'recurrence'>): (total: number) => { message: string } {
  const next = task.recurrence && task.dueDate ? getNextDueDate(task.dueDate, task.recurrence) : null;
  return (n) => ({ message: n === 1 ? `Completed “${task.title}”${next ? ` · next ${dayjs(next).format('ddd D MMM')}` : ''}` : `${n} tasks completed` });
}

/**
 * Says "Completed" the moment a tick starts (the row is still playing its frames and the write follows). Undo before the
 * write calls `cancel` (the tick never happens); after it, the completion is taken back.
 */
export function announceCompletion(task: Pick<Task, 'id' | 'title' | 'dueDate' | 'recurrence'>, cancel: () => void): void {
  const entry: { step: (() => void) | null; holder: { id: string }; announcedStep: (() => void) | null } = { step: null, holder: { id: '' }, announcedStep: null };
  announced.set(task.id, entry);
  // A step on the undo stack from the moment the toast shows, so Cmd/Ctrl+Z right after a click takes the tick back too
  // (it found nothing to undo until the write, 1.4 s later).
  entry.announcedStep = registerTaskUndo(() => {
    if (entry.step) entry.step();
    else {
      announced.delete(task.id);
      cancel();
    }
  });
  entry.holder = groupedToast('completed', entry.announcedStep, completedSpec(task));
}

/** The tick was cancelled: no commit will come for the announced toast, so its "Completed" toast goes too (or counts one less). */
export function dropAnnouncement(id: string): void {
  const entry = announced.get(id);
  if (entry?.announcedStep) withdrawTaskUndo(entry.announcedStep);
  announced.delete(id);
}

/** Toggles one task done or open and returns the step that takes it back (also registered for Cmd/Ctrl+Z); no toast. */
function toggleOne(id: string): (() => void) | null {
  const { tasksById, updateTask, handleRecurrenceCompletion } = useTasksStore.getState();
  const task = tasksById[id];
  if (!task) return null;
  const completed = !task.completed;
  updateTask(id, { completed, completedAt: completed ? new Date().toISOString() : undefined });
  if (!completed) return registerTaskUndo(() => useTasksStore.getState().updateTask(id, { completed: true, completedAt: task.completedAt }));

  let next: string | null = null;
  if (task.recurrence && task.dueDate) {
    void handleRecurrenceCompletion(id).then((created) => {
      next = created;
    });
  }
  return registerTaskUndo(() => {
    useTasksStore.getState().updateTask(id, { completed: false, completedAt: undefined, recurrence: task.recurrence });
    // The next instance of a series that was just completed goes with the undo.
    if (next) {
      const spawned = next;
      persist(offlineDeleteTask(spawned), 'Could not undo the repeat');
      useTasksStore.setState((state) => ({ tasksById: omit(state.tasksById, [spawned]) }));
    }
  });
}

/** Changes the same fields of several tasks and offers one Undo that puts each task's old values back. */
function patchTasks(ids: string[], updates: Partial<Task> | ((task: Task) => Partial<Task>), message: string): void {
  const { tasksById, updateTask } = useTasksStore.getState();
  const before = ids.flatMap((id) => {
    const task = tasksById[id];
    if (!task) return [];
    const patch = typeof updates === 'function' ? updates(task) : updates;
    const old: Partial<Task> = {};
    for (const key of Object.keys(patch) as Array<keyof Task>) Object.assign(old, { [key]: task[key] });
    return [{ id, old, patch }];
  });
  if (before.length === 0) return;
  for (const { id, patch } of before) updateTask(id, patch);
  toastSuccess(message, registerTaskUndo(() => before.forEach(({ id, old }) => useTasksStore.getState().updateTask(id, old))));
}

/** Removes tasks without a toast; returns them. */
function removeQuietly(ids: string[]): Task[] {
  const known = ids.filter((id) => useTasksStore.getState().tasksById[id]);
  const removed = known.flatMap((id) => useTasksStore.getState().tasksById[id] ?? []);
  if (known.length === 0) return removed;
  useTasksStore.setState(
    (state) => ({ tasksById: Object.fromEntries(Object.entries(state.tasksById).filter(([id]) => !known.includes(id))) }),
    false,
    'removeMany',
  );
  for (const id of known) persist(offlineDeleteTask(id), 'Could not delete the task');
  return removed;
}

/** Deletes tasks with one toast (a bulk delete or clear); its Undo creates them all again. */
function removeMany(ids: string[], message?: string): void {
  const removed = removeQuietly(ids);
  const known = removed.map((t) => t.id);
  if (known.length === 0) return;
  const undo = registerTaskUndo(() => {
    for (const task of removed) void useTasksStore.getState().addTask(omit(task, RECORD_FIELDS));
  });
  if (message) toastSuccess(message, undo);
  else groupedToast('deleted', undo, (n) => ({ message: n === 1 ? 'Deleted 1 task' : `${n} tasks deleted` }), known.length);
}

/** The tasks as a list, stable while they do not change. */
export function useTaskList(): Task[] {
  const tasksById = useTasksStore((s) => s.tasksById);
  return useMemo(() => Object.values(tasksById), [tasksById]);
}

/** Follows the sync engine: its task events update the store. Returns the function that stops following. */
export function connectTasksStore(): () => void {
  return syncEngine.subscribe((event: SyncEvent) => {
    const store = useTasksStore.getState();
    if (event.type === 'tasks-changed') {
      const data = event.data as DataChangeEvent<TaskRecord>;
      if (data.action === 'bulk-load') store.applyBulkLoad(data.records ?? []);
      else store.applyChange(data);
    } else if (event.type === 'data-loaded') {
      store.setLoading(false);
    }
  });
}
