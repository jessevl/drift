/**
 * @file useTaskContextMenu.tsx
 * @description The menu of a task (right click, long press or the keyboard's menu key), in the shared grammar: a quick row (Done, Today, Tomorrow, Copy), the priority, move to a list, and delete last. When the task is part of a selection the menu acts on all of them.
 * Ported from planneer@a73f6b2:frontend/src/hooks/useTaskContextMenu.tsx
 *
 * It renders into the shared floating panel and menu list. "Move to a list"
 * opens the destination picker in its task-list mode. Deleting asks for no confirmation: it can be undone from the toast.
 * Used by: the task list, the board and the table.
 */
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { toastError, toastSuccess } from '@frameer/components';
import { Calendar, CalendarCheck, CalendarClock, Check, Copy, Flag, FolderInput, Tag, Trash2, User } from '@/items/icons/lucide';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList, type MenuEntry } from '@/items/ui/MenuList';
import type { PanelAnchor } from '@/items/ui/anchor';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { useTaskBulkStore } from '@/stores/taskBulkStore';
import { useTasksStore } from '@/stores/tasksStore';
import { dueMessage, quickDay, taskCount } from './bulkEdits';
import { TASK_KEY_HINTS } from './taskKeys';

/** The tasks a menu opened on `taskId` acts on: the selection if the task is in it, else just the task. */
export function effectiveIds(taskId: string): string[] {
  const selected = useSelectionStore
    .getState()
    .getSelected()
    .filter((ref) => ref.type === 'task')
    .map((ref) => ref.id);
  return selected.includes(taskId) ? selected : [taskId];
}

/** The priorities a task can have, in the order the menu lists them. */
const PRIORITIES = ['Low', 'Medium', 'High'] as const;

/**
 * The menu entries for tasks, in the shared grammar: a quick row (Done, Today, Tomorrow, Copy), then priority and the
 * list to move to, and Delete last. Exported for tests.
 */
export function taskMenuEntries(ids: readonly string[], anchor: PanelAnchor = { x: 200, y: 200 }): MenuEntry[] {
  const store = useTasksStore.getState();
  const tasks = ids.flatMap((id) => store.tasksById[id] ?? []);
  if (tasks.length === 0) return [];
  const many = tasks.length > 1;
  const allDone = tasks.every((t) => t.completed);
  const today = quickDay('today');
  const tomorrow = quickDay('tomorrow');
  const idList = [...ids];
  const dueTo = (iso: string) => {
    store.patchTasks(idList, { dueDate: iso }, dueMessage(idList, iso));
    clear();
  };
  const icon = (Icon: typeof Check) => <Icon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />;
  const clear = () => useSelectionStore.getState().clearSelection();
  const priority = tasks.every((t) => t.priority === tasks[0]?.priority) ? (tasks[0]?.priority ?? '') : null;

  const entries: MenuEntry[] = [
    {
      id: 'complete',
      label: allDone ? 'Undo' : 'Done',
      icon: icon(Check),
      quick: true,
      hint: TASK_KEY_HINTS.complete,
      onSelect: () => {
        if (many && !allDone) store.toggleCompleteTasks(tasks.filter((t) => !t.completed).map((t) => t.id));
        else for (const task of tasks) if (task.completed === allDone) store.toggleComplete(task.id);
        clear();
      },
    },
    {
      id: 'today',
      label: 'Today',
      icon: icon(CalendarCheck),
      quick: true,
      hint: TASK_KEY_HINTS.today,
      disabled: tasks.every((t) => t.dueDate === today),
      onSelect: () => dueTo(today),
    },
    {
      id: 'tomorrow',
      label: 'Tomorrow',
      icon: icon(CalendarClock),
      quick: true,
      hint: TASK_KEY_HINTS.tomorrow,
      onSelect: () => dueTo(tomorrow),
    },
  ];
  if (!many) {
    entries.push({
      id: 'duplicate',
      label: 'Make a copy',
      icon: icon(Copy),
      quick: true,
      onSelect: () => {
        const source = tasks[0];
        if (!source) return;
        void store.duplicateTask(source.id).then((id) => (id ? toastSuccess('Task copied') : toastError('Could not copy the task')));
      },
    });
  }
  entries.push(
    { id: 'next-week', label: 'Next week', icon: icon(CalendarClock), hint: TASK_KEY_HINTS.nextWeek, onSelect: () => dueTo(quickDay('nextWeek')) },
    { id: 'pick-date', label: 'Pick a date…', icon: icon(Calendar), hint: TASK_KEY_HINTS.pickDate, onSelect: () => useTaskBulkStore.getState().show('due', idList, anchor) },
  );
  if (many) {
    entries.push(
      { id: 'tag', label: 'Tag…', icon: icon(Tag), hint: TASK_KEY_HINTS.tag, onSelect: () => useTaskBulkStore.getState().show('tag', idList, anchor) },
      { id: 'assignee', label: 'Assignee…', icon: icon(User), hint: TASK_KEY_HINTS.assign, onSelect: () => useTaskBulkStore.getState().show('assignee', idList, anchor) },
    );
  }
  PRIORITIES.forEach((level, index) => {
    entries.push({
      id: `priority-${level.toLowerCase()}`,
      label: level,
      heading: index === 0 ? (many ? `Priority · ${tasks.length} tasks` : 'Priority') : undefined,
      icon: icon(Flag),
      checked: priority === level,
      hint: TASK_KEY_HINTS[level === 'High' ? 'high' : level === 'Medium' ? 'medium' : 'low'],
      onSelect: () => store.patchTasks(idList, { priority: priority === level ? undefined : level }, `Priority ${priority === level ? 'cleared' : level.toLowerCase()} for ${taskCount(idList.length)}`),
    });
  });
  entries.push({ id: 'move', label: 'Move to…', icon: icon(FolderInput), hint: TASK_KEY_HINTS.move, onSelect: () => useDestinationPickerStore.getState().requestTasks([...ids]), divider: true });
  entries.push({
    id: 'delete',
    label: many ? `Delete ${tasks.length} tasks` : 'Delete',
    icon: icon(Trash2),
    danger: true,
    divider: true,
    hint: TASK_KEY_HINTS.delete,
    onSelect: () => {
      if (many) store.deleteTasks(ids as string[]);
      else store.deleteTask(tasks[0]?.id ?? '');
      clear();
    },
  });
  return entries;
}

export interface TaskContextMenu {
  /** Opens the menu for a task at a point or under a button. */
  open: (taskId: string, anchor: PanelAnchor) => void;
  /** Render this once in the view. */
  element: ReactNode;
}

export function useTaskContextMenu(): TaskContextMenu {
  const [state, setState] = useState<{ ids: string[]; anchor: PanelAnchor } | null>(null);
  const open = useCallback((taskId: string, anchor: PanelAnchor) => setState({ ids: effectiveIds(taskId), anchor }), []);
  const close = useCallback(() => setState(null), []);

  const element = useMemo(
    () =>
      state ? (
        <FloatingPanel anchor={state.anchor} onClose={close} label="Task actions" role="menu">
          <MenuList entries={taskMenuEntries(state.ids, state.anchor)} onDone={close} />
        </FloatingPanel>
      ) : null,
    [state, close],
  );
  return { open, element };
}
