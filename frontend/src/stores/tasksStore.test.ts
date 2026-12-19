/**
 * @file tasksStore.test.ts
 * @description Tests the tasks store: it follows the engine's events, sends its actions through the adapter (clearing a field sends its empty value), completes recurring tasks into their next instance, undoes a delete by creating the task again, and batches subtask saves.
 * Ported from planneer@a73f6b2:frontend/src/stores/tasksStore.test.ts
 *
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TaskRecord } from '@/api/taskRecordsApi';
import type { SyncEvent } from '@/sync/engine';
import { undoLastTaskAction } from './tasksUndo';

const listeners = new Set<(event: SyncEvent) => void>();
vi.mock('@/sync/engine', () => ({
  syncEngine: {
    subscribe: (listener: (event: SyncEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  },
}));

let created = 0;
const adapter = {
  offlineCreateTask: vi.fn(async (input: Record<string, unknown>) => ({ workspace: 'w', completed: false, ...input, id: (input.id as string | undefined) ?? `new-${++created}` })),
  offlineUpdateTask: vi.fn(async () => undefined),
  offlineDeleteTask: vi.fn(async () => undefined),
};
vi.mock('@/sync/adapter', () => adapter);

const toasts: Array<{ id: string; message: string; undo?: (() => void) | undefined }> = [];
let toastCount = 0;
// The same shape as the kit's store: adding returns an id, removing takes the toast away.
const fakeToastStore = {
  get toasts() {
    return toasts;
  },
  addToast: ({ message, onUndo }: { message: string; onUndo?: () => void }) => {
    const id = `t${++toastCount}`;
    toasts.push({ id, message, undo: onUndo });
    return id;
  },
  removeToast: (id: string) => {
    const at = toasts.findIndex((t) => t.id === id);
    if (at >= 0) toasts.splice(at, 1);
  },
};
vi.mock('@frameer/components', () => ({
  toastSuccess: (message: string, undo?: () => void) => fakeToastStore.addToast({ message, onUndo: undo }),
  toastError: (message: string) => fakeToastStore.addToast({ message }),
  useToastStore: { getState: () => fakeToastStore },
}));

const { connectTasksStore, useTasksStore } = await import('./tasksStore');

const store = () => useTasksStore.getState();
const emit = (event: SyncEvent) => listeners.forEach((l) => l(event));

const record = (id: string, extra: Partial<TaskRecord> = {}): TaskRecord => ({ id, workspace: 'w', list: 'work', title: id, completed: false, ...extra });
const seed = (...records: TaskRecord[]) => store().applyBulkLoad(records);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-09T12:00:00'));
  store().reset();
  toasts.length = 0;
  created = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('following the engine', () => {
  it('loads a bulk set, replacing what was there', () => {
    seed(record('a'), record('b'));
    store().applyBulkLoad([record('c')]);
    expect(Object.keys(store().tasksById)).toEqual(['c']);
    expect(store().isLoading).toBe(false);
  });

  it('reads records into tasks: empty fields are absent, junk is ignored', () => {
    seed(record('a', { dueDate: '', priority: '', description: '', recurrence: null, subtasks: [{ id: 's', title: 'x', completed: true }, 'junk'] }));
    expect(store().tasksById.a).toEqual({ id: 'a', workspace: 'w', list: 'work', title: 'a', completed: false, subtasks: [{ id: 's', title: 'x', completed: true }] });
  });

  it('applies create, update and delete events from connectTasksStore', () => {
    const stop = connectTasksStore();
    emit({ type: 'tasks-changed', data: { action: 'bulk-load', records: [record('a')] } });
    emit({ type: 'tasks-changed', data: { action: 'create', record: record('b') } });
    emit({ type: 'tasks-changed', data: { action: 'update', record: record('a', { title: 'Renamed' }) } });
    expect(store().tasksById.a?.title).toBe('Renamed');
    expect(store().tasksById.b).toBeDefined();
    emit({ type: 'tasks-changed', data: { action: 'delete', recordId: 'a' } });
    expect(store().tasksById.a).toBeUndefined();
    stop();
    emit({ type: 'tasks-changed', data: { action: 'delete', recordId: 'b' } });
    expect(store().tasksById.b).toBeDefined();
  });
});

describe('a tick from elsewhere', () => {
  it('a change that completes an open task makes its row leave; a local tick and a reopen do not', async () => {
    const { useRemoteLeaveStore } = await import('./remoteLeaveStore');
    useRemoteLeaveStore.setState({ byTask: {} });
    const stop = connectTasksStore();
    seed(record('a'), record('b'));
    emit({ type: 'tasks-changed', data: { action: 'update', record: record('a', { completed: true }) } });
    expect(useRemoteLeaveStore.getState().byTask.a).toBe('holding');
    // A local tick changes the store first, so its own event finds the task already done.
    store().toggleComplete('b');
    emit({ type: 'tasks-changed', data: { action: 'update', record: record('b', { completed: true }) } });
    expect(useRemoteLeaveStore.getState().byTask.b).toBeUndefined();
    // Reopened elsewhere while it leaves: it stays.
    emit({ type: 'tasks-changed', data: { action: 'update', record: record('a') } });
    expect(useRemoteLeaveStore.getState().byTask.a).toBeUndefined();
    stop();
  });
});

describe('addTask', () => {
  it('creates a task in a list and stores it', async () => {
    const id = await store().addTask({ list: 'work', title: '  Order boards  ', dueDate: '2026-10-10', priority: 'High', tag: 'renovation' });
    expect(adapter.offlineCreateTask).toHaveBeenCalledWith({ list: 'work', title: 'Order boards', dueDate: '2026-10-10', priority: 'High', tag: 'renovation' });
    expect(store().tasksById[id]).toMatchObject({ title: 'Order boards', dueDate: '2026-10-10', priority: 'High', tag: 'renovation', list: 'work', completed: false });
  });

  it('refuses an empty title', async () => {
    expect(await store().addTask({ list: 'work', title: '   ' })).toBe('');
    expect(adapter.offlineCreateTask).not.toHaveBeenCalled();
  });

  it('duplicates a task with fresh, open subtasks and no recurrence history', async () => {
    seed(record('a', { title: 'Plan', subtasks: [{ id: 's1', title: 'One', completed: true }], priority: 'Low', completedAt: '2026-10-01T00:00:00Z' }));
    const id = await store().duplicateTask('a');
    const copy = store().tasksById[id];
    expect(copy?.title).toBe('Plan (copy)');
    expect(copy?.completed).toBe(false);
    expect(copy?.subtasks?.[0]).toMatchObject({ title: 'One', completed: false });
    expect(copy?.subtasks?.[0]?.id).not.toBe('s1');
  });
});

describe('updateTask', () => {
  it('updates the store at once and sends the change', () => {
    seed(record('a'));
    store().updateTask('a', { title: 'New' });
    expect(store().tasksById.a?.title).toBe('New');
    expect(adapter.offlineUpdateTask).toHaveBeenCalledWith('a', { title: 'New' });
  });

  it('sends the empty value of a cleared field, so the server clears it too', () => {
    seed(record('a', { dueDate: '2026-10-10', priority: 'High', tag: 'x' }));
    store().updateTask('a', { dueDate: undefined, priority: undefined, tag: undefined, recurrence: undefined });
    expect(adapter.offlineUpdateTask).toHaveBeenCalledWith('a', { dueDate: '', priority: '', tag: '', recurrence: null });
    expect(store().tasksById.a?.dueDate).toBeUndefined();
  });

  it('ignores an unknown task', () => {
    store().updateTask('missing', { title: 'x' });
    expect(adapter.offlineUpdateTask).not.toHaveBeenCalled();
  });

  it('moves tasks to another list and clears their section', () => {
    seed(record('a', { sectionId: 's1' }));
    store().moveTasksToList(['a'], 'home');
    expect(store().tasksById.a).toMatchObject({ list: 'home' });
    expect(store().tasksById.a?.sectionId).toBeUndefined();
    expect(adapter.offlineUpdateTask).toHaveBeenCalledWith('a', { list: 'home', sectionId: '' });
  });

  it('says what moved and where: the title of one task, the count of several', () => {
    seed(record('a', { title: 'Pay rent' }), record('b'), record('c'));
    store().moveTasksToList(['a'], 'home', undefined, 'Household');
    expect(toasts.at(-1)?.message).toBe('Moved “Pay rent” to Household');
    store().moveTasksToList(['b', 'c'], 'home', undefined, 'Household');
    expect(toasts.at(-1)?.message).toBe('Moved 2 tasks to Household');
  });

  it('gives manual positions in steps', () => {
    seed(record('a'), record('b'));
    store().setTasksOrder(['b', 'a']);
    expect(store().tasksById.b?.order).toBe(1024);
    expect(store().tasksById.a?.order).toBe(2048);
  });
});

describe('deleteTask', () => {
  it('removes the task and queues the delete', () => {
    seed(record('a'));
    store().deleteTask('a');
    expect(store().tasksById.a).toBeUndefined();
    expect(adapter.offlineDeleteTask).toHaveBeenCalledWith('a');
  });

  it('undo creates the task again with the same id and its fields', async () => {
    seed(record('a', { title: 'Keep', dueDate: '2026-10-10', completed: true }));
    store().deleteTask('a');
    toasts[0]?.undo?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(adapter.offlineCreateTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', title: 'Keep', dueDate: '2026-10-10', completed: true, list: 'work' }));
    expect(store().tasksById.a?.title).toBe('Keep');
  });

  it('deletes in bulk with one combined toast that undoes all', async () => {
    seed(record('a'), record('b'));
    store().deleteTasks(['a', 'b']);
    expect(toasts.map((t) => t.message)).toEqual(['2 tasks deleted']);
    toasts[0]?.undo?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(store().tasksById).sort()).toEqual(['a', 'b']);
  });

  it('clears completed tasks with one toast that undoes it', async () => {
    seed(record('a', { completed: true }), record('b'), record('c', { completed: true, list: 'home' }));
    store().clearCompletedTasks('work');
    expect(Object.keys(store().tasksById).sort()).toEqual(['b', 'c']);
    expect(toasts.map((t) => t.message)).toEqual(['Cleared 1 completed task']);
    toasts[0]?.undo?.();
    await vi.advanceTimersByTimeAsync(0);
    expect(store().tasksById.a).toMatchObject({ completed: true, list: 'work' });
    toasts.length = 0;
    store().deleteTasks(['a', 'b', 'c']);
    expect(store().tasksById).toEqual({});
  });

  it('clears nothing, quietly, when no task is completed', () => {
    seed(record('a'));
    store().clearCompletedTasks();
    expect(Object.keys(store().tasksById)).toEqual(['a']);
    expect(toasts).toEqual([]);
  });
});

describe('completing', () => {
  it('completes and reopens a task, with a toast that undoes it', () => {
    seed(record('a'));
    store().toggleComplete('a');
    expect(store().tasksById.a?.completed).toBe(true);
    expect(store().tasksById.a?.completedAt).toBeDefined();
    toasts[0]?.undo?.();
    expect(store().tasksById.a?.completed).toBe(false);
    expect(store().tasksById.a?.completedAt).toBeUndefined();
    store().toggleComplete('a');
    store().toggleComplete('a');
    expect(store().tasksById.a?.completed).toBe(false);
  });

  it('names the next date in the toast of a repeating task and moves an open panel to the next one', async () => {
    const { useTaskUiStore } = await import('./taskUiStore');
    seed(record('a', { title: 'Bins', dueDate: '2026-10-09', recurrence: { type: 'weekly', interval: 1, endType: 'never', anchorDate: '2026-10-09' } }));
    useTaskUiStore.getState().selectTask('a');
    store().toggleComplete('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(toasts.map((t) => t.message)).toEqual(['Completed “Bins” · next Fri 16 Oct']);
    const next = Object.values(store().tasksById).find((t) => t.id !== 'a');
    expect(useTaskUiStore.getState().selectedTaskId).toBe(next?.id);
  });

  it('counts ticks in a row in one toast whose Undo takes them all back, and removes it when undone', () => {
    seed(record('a'), record('b'), record('c'));
    store().toggleComplete('a');
    store().toggleComplete('b');
    store().toggleComplete('c');
    expect(toasts.map((t) => t.message)).toEqual(['3 tasks completed']);
    toasts[0]?.undo?.();
    expect(['a', 'b', 'c'].map((id) => store().tasksById[id]?.completed)).toEqual([false, false, false]);
    expect(toasts).toEqual([]);
    // A second run does nothing.
    expect(undoLastTaskAction()).toBe(false);
  });

  it('counts announced ticks (the toast goes up at the click) and undoes them with the one Undo', async () => {
    const { announceCompletion } = await import('./tasksStore');
    seed(record('a'), record('b'));
    const cancelled: string[] = [];
    announceCompletion({ id: 'a', title: 'a' }, () => cancelled.push('a'));
    announceCompletion({ id: 'b', title: 'b' }, () => cancelled.push('b'));
    expect(toasts.map((t) => t.message)).toEqual(['2 tasks completed']);
    toasts[0]?.undo?.();
    expect(cancelled.sort()).toEqual(['a', 'b']);
    expect(toasts).toEqual([]);
  });

  it('Cmd/Ctrl+Z takes back only the latest tick of a counting toast, and the toast then counts one less', () => {
    seed(record('a'), record('b'), record('c'));
    store().toggleComplete('a');
    store().toggleComplete('b');
    store().toggleComplete('c');
    expect(undoLastTaskAction()).toBe(true);
    expect(['a', 'b', 'c'].map((id) => store().tasksById[id]?.completed)).toEqual([true, true, false]);
    expect(toasts.map((t) => t.message)).toEqual(['2 tasks completed']);
    expect(undoLastTaskAction()).toBe(true);
    expect(toasts.map((t) => t.message)).toEqual(['Completed “a”']);
    toasts[0]?.undo?.();
    expect(store().tasksById.a?.completed).toBe(false);
    expect(toasts).toEqual([]);
    expect(undoLastTaskAction()).toBe(false);
  });

  it('ticks more than 4 s apart get a toast each', () => {
    seed(record('a'), record('b'), record('c'));
    store().toggleComplete('a');
    vi.advanceTimersByTime(2000);
    store().toggleComplete('b');
    vi.advanceTimersByTime(4100);
    store().toggleComplete('c');
    expect(toasts.map((t) => t.message)).toEqual(['2 tasks completed', 'Completed “c”']);
    toasts[1]?.undo?.();
    expect(['a', 'b', 'c'].map((id) => store().tasksById[id]?.completed)).toEqual([true, true, false]);
  });

  it('a tick taken back before it was written takes its Completed toast with it', async () => {
    const { announceCompletion, dropAnnouncement } = await import('./tasksStore');
    seed(record('a'), record('b'));
    announceCompletion({ id: 'a', title: 'a' }, () => undefined);
    dropAnnouncement('a');
    expect(toasts).toEqual([]);
    announceCompletion({ id: 'a', title: 'a' }, () => undefined);
    announceCompletion({ id: 'b', title: 'b' }, () => undefined);
    dropAnnouncement('b');
    expect(toasts.map((t) => t.message)).toEqual(['Completed “a”']);
    expect(undoLastTaskAction()).toBe(true);
    expect(toasts).toEqual([]);
  });

  it('takes the toast away when Cmd/Ctrl+Z undoes its step', () => {
    seed(record('a'));
    store().toggleComplete('a');
    expect(toasts).toHaveLength(1);
    expect(undoLastTaskAction()).toBe(true);
    expect(toasts).toEqual([]);
  });

  it('does not merge a delete into a completion toast', () => {
    seed(record('a'), record('b'));
    store().toggleComplete('a');
    store().deleteTask('b');
    expect(toasts.map((t) => t.message)).toEqual(['Completed “a”', 'Deleted “b”']);
  });

  it('completing a recurring task creates the next instance with the next due date', async () => {
    seed(
      record('a', {
        title: 'Water plants',
        dueDate: '2026-10-09',
        recurrence: { type: 'weekly', interval: 1, endType: 'never', anchorDate: '2026-10-09' },
        subtasks: [{ id: 's1', title: 'Fern', completed: true }],
        tag: 'home',
      }),
    );
    store().toggleComplete('a');
    await vi.advanceTimersByTimeAsync(0);

    const tasks = Object.values(store().tasksById);
    expect(tasks).toHaveLength(2);
    const next = tasks.find((t) => t.id !== 'a');
    expect(next).toMatchObject({ title: 'Water plants', dueDate: '2026-10-16', completed: false, tag: 'home', list: 'work' });
    expect(next?.recurrence).toMatchObject({ type: 'weekly', completedCount: 1 });
    expect(next?.subtasks?.[0]).toMatchObject({ title: 'Fern', completed: false });
    // The completed one is only history now.
    expect(store().tasksById.a?.recurrence).toBeUndefined();
    expect(store().tasksById.a?.completed).toBe(true);
  });

  it('does not repeat a series that has ended, and keeps the subtasks out when asked', async () => {
    seed(record('a', { dueDate: '2026-10-09', recurrence: { type: 'daily', interval: 1, endType: 'count', endCount: 1, completedCount: 1, anchorDate: '2026-10-09' } }));
    store().toggleComplete('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(store().tasksById)).toEqual(['a']);
    expect(store().tasksById.a?.recurrence).toBeUndefined();

    seed(record('b', { dueDate: '2026-10-09', subtasks: [{ id: 's', title: 'x', completed: false }], copySubtasksOnRecur: false, recurrence: { type: 'daily', interval: 1, endType: 'never', anchorDate: '2026-10-09' } }));
    store().toggleComplete('b');
    await vi.advanceTimersByTimeAsync(0);
    const next = Object.values(store().tasksById).find((t) => t.id !== 'b');
    expect(next?.dueDate).toBe('2026-10-10');
    expect(next?.subtasks).toBeUndefined();
  });

  it('undo reopens the task, brings the repeat back and removes the next instance', async () => {
    seed(record('a', { dueDate: '2026-10-09', recurrence: { type: 'daily', interval: 1, endType: 'never', anchorDate: '2026-10-09' } }));
    store().toggleComplete('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(Object.keys(store().tasksById)).toHaveLength(2);
    toasts[0]?.undo?.();
    expect(Object.keys(store().tasksById)).toEqual(['a']);
    expect(store().tasksById.a).toMatchObject({ completed: false, recurrence: { type: 'daily' } });
  });
});

describe('subtasks', () => {
  it('adds, toggles, reorders and deletes subtasks, sending them once after a pause', () => {
    seed(record('a'));
    const first = store().addSubtask('a', ' One ');
    const second = store().addSubtask('a', 'Two');
    expect(store().tasksById.a?.subtasks?.map((s) => s.title)).toEqual(['One', 'Two']);
    store().toggleSubtask('a', first);
    store().reorderSubtasks('a', [second, first]);
    expect(store().tasksById.a?.subtasks?.map((s) => s.title)).toEqual(['Two', 'One']);
    expect(adapter.offlineUpdateTask).not.toHaveBeenCalled();

    vi.advanceTimersByTime(600);
    expect(adapter.offlineUpdateTask).toHaveBeenCalledTimes(1);
    expect(adapter.offlineUpdateTask).toHaveBeenCalledWith('a', { subtasks: [expect.objectContaining({ title: 'Two' }), expect.objectContaining({ title: 'One', completed: true })] });

    store().deleteSubtask('a', second);
    expect(store().tasksById.a?.subtasks).toHaveLength(1);
  });

  it('ignores an empty subtask title', () => {
    seed(record('a'));
    expect(store().addSubtask('a', '  ')).toBe('');
  });
});

describe('batch operations', () => {
  it('updates and completes several tasks', () => {
    seed(record('a'), record('b'));
    store().updateTasks(['a', 'b'], { priority: 'High' });
    expect(store().tasksById.b?.priority).toBe('High');
    store().toggleCompleteTasks(['a', 'b']);
    expect(store().tasksById.a?.completed).toBe(true);
  });

  it('reset empties the store and drops pending subtask saves', () => {
    seed(record('a'));
    store().addSubtask('a', 'x');
    store().reset();
    vi.advanceTimersByTime(1000);
    expect(store().tasksById).toEqual({});
    expect(adapter.offlineUpdateTask).not.toHaveBeenCalled();
  });
});

describe('undo of the last task action (Cmd/Ctrl+Z)', () => {
  it('undoes complete, then a bulk reschedule, newest first, each once', () => {
    seed(record('a', { dueDate: '2026-10-10' }), record('b', { dueDate: '2026-10-11' }));
    store().toggleComplete('a');
    store().patchTasks(['a', 'b'], { dueDate: '2026-11-01' }, 'Moved 2 tasks');
    expect(undoLastTaskAction()).toBe(true);
    expect(store().tasksById.a).toMatchObject({ dueDate: '2026-10-10', completed: true });
    expect(store().tasksById.b?.dueDate).toBe('2026-10-11');
    expect(undoLastTaskAction()).toBe(true);
    expect(store().tasksById.a?.completed).toBe(false);
    expect(undoLastTaskAction()).toBe(false);
  });

  it('gives one toast for a bulk complete and undoes all of them', () => {
    seed(record('a'), record('b'), record('c', { completed: true }));
    toasts.length = 0;
    store().toggleCompleteTasks(['a', 'b']);
    expect(toasts.map((t) => t.message)).toEqual(['2 tasks completed']);
    toasts[0]?.undo?.();
    expect(store().tasksById.a?.completed).toBe(false);
    expect(store().tasksById.b?.completed).toBe(false);
    expect(undoLastTaskAction()).toBe(false);
  });
});
