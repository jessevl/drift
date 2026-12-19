/**
 * @file TaskCollection.tsx
 * @description The tasks of a view in the chosen mode (list, board or table): groups them, sorts inside the groups, and wires what the three modes share: opening a task in the side panel, ticking, selecting (Cmd/Ctrl/Shift click), the task menu, dragging onto a group or a row, and the + on a group header.
 * Based on planneer@a73f6b2:frontend/src/views/TasksView.tsx (the handlers between the store and the three views)
 *
 * The landing views and the task list view both render this; they differ in which tasks they pass and where a new task goes.
 * Used by: the tasks landing and the task list view.
 */
import { useCallback, useEffect, useMemo, type MouseEvent, type ReactNode } from 'react';
import type { Item } from '@/items/types';
import { dayOfGroupKey } from '@/lib/dateGroups';
import { getToday } from '@/lib/dateUtils';
import { computeTaskDropUpdates, groupTasksBy, NO_SECTION, sortTasksWithinGroups, type TaskGroup } from '@/stores/selectors/tasks';
import { useSelectionStore, type ItemRef } from '@/stores/selectionStore';
import { useTaskKeyFocusStore } from '@/stores/taskKeyFocusStore';
import { openTaskInPanel, useTaskUiStore, type CreateDefaults } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import { groupCreateDefaults } from './groupDefaults';
import { KanbanView } from './KanbanView';
import { TaskList } from './TaskList';
import { BulkTaskPicker } from './BulkTaskPicker';
import { warmPopovers, whenIdle } from './warmPopovers';
import { TaskSelectionPill } from './TaskSelectionPill';
import type { Section, Task } from './types';
import { useTaskKeys } from './useTaskKeys';
import { useTaskFindStore } from '@/stores/taskFindStore';
import { findTasks } from './findTasks';
import { useTaskContextMenu } from './useTaskContextMenu';
import { useWorkspaceMembers } from './useWorkspaceMembers';
import { useRowsReady } from '@/lib/useRowsReady';
import type { TaskView } from './viewConfig';

interface TaskCollectionProps {
  tasks: readonly Task[];
  view: TaskView;
  sections: readonly Section[];
  /** The live task lists, to name the groups of "by list" and to show each row's list. */
  lists: readonly Item[];
  /** Show each task's list (the views that mix lists). */
  showList: boolean;
  /** Identifies the container of the selection, so it clears when the view changes. */
  selectionKey: string;
  /** What a task added from here starts with (the list of this view, today's date). */
  createDefaults: CreateDefaults;
  /** Shown instead of the groups when there are no tasks. */
  empty: ReactNode;
  /** Upcoming: grouped by date, every day to Sunday is a section (a column on the board) even when it is empty. */
  upcoming?: boolean;
}

/** One function for every row, so the memoised rows are not drawn again when the list is. */
const toggleTask = (id: string): void => useTasksStore.getState().toggleComplete(id);

const taskRef = (id: string): ItemRef => ({ type: 'task', id });

/** The groups to show: empty ones go, except a list's sections and Upcoming's days (every column stays a place to drop and add). */
function visibleGroups(groups: readonly TaskGroup[], groupBy: TaskView['groupBy']): TaskGroup[] {
  return groups.filter((group) => group.tasks.length > 0 || (groupBy === 'section' && group.key !== NO_SECTION) || (groupBy === 'date' && dayOfGroupKey(group.key) !== null));
}

/**
 * The rows wait one background render (useRowsReady): the press that opens a view paints the view's heading and tools at once, and
 * the rows, the bulk of the work, follow in a render React splits into slices; so do they when the tasks first arrive on the device. The room they take is held meanwhile.
 */
export function TaskCollection(props: TaskCollectionProps) {
  const loaded = useTasksStore((s) => s.loaded);
  const ready = useRowsReady(loaded ? props.selectionKey : `${props.selectionKey}:loading`);
  return ready ? <TaskRows {...props} /> : <div data-testid="tasks-loading" aria-busy="true" className="min-h-[40vh]" />;
}

function TaskRows({ tasks: allTasks, view, sections, lists, showList, selectionKey, createDefaults, empty, upcoming = false }: TaskCollectionProps) {
  const loaded = useTasksStore((s) => s.loaded);
  const find = useTaskFindStore((s) => s.query);
  // The find field narrows what the view shows, by words, whatever the grouping.
  const tasks = useMemo(() => findTasks(allTasks, find), [allTasks, find]);
  const today = useMemo(() => getToday(), []);
  const listsById = useMemo(() => new Map(lists.map((list) => [list.id, list])), [lists]);
  const groups = useMemo(() => visibleGroups(sortTasksWithinGroups(groupTasksBy(tasks, view.groupBy, today, { lists, sections, upcoming }), view.sortBy, view.sortDirection), view.groupBy), [tasks, view.groupBy, view.sortBy, view.sortDirection, today, lists, sections, upcoming]);

  const selection = useSelectionStore((s) => s.selected);
  const selectedIds = useMemo(() => new Set(Object.values(selection).filter((ref) => ref.type === 'task').map((ref) => ref.id)), [selection]);
  const openTaskId = useTaskUiStore((s) => s.selectedTaskId);
  const menu = useTaskContextMenu();
  useTaskKeys();
  // The board shows who a task is assigned to; the members load only when one is.
  // Drawn once while idle so the first opening of a popover is as quick as the second.
  useEffect(() => {
    let cancel: () => void = () => undefined;
    const stop = whenIdle(() => {
      cancel = warmPopovers();
    });
    return () => {
      stop();
      cancel();
    };
  }, []);
  const members = useWorkspaceMembers(view.mode === 'board' && tasks.some((task) => task.assignee !== undefined));

  // The visible order is what Shift-click ranges and select-all walk over.
  useEffect(() => {
    useSelectionStore.getState().setVisible(selectionKey, groups.flatMap((group) => group.tasks.map((task) => taskRef(task.id))));
  }, [selectionKey, groups]);

  const onSelectClick = useCallback((id: string, event: MouseEvent): boolean => {
    const store = useSelectionStore.getState();
    if (event.shiftKey || event.metaKey || event.ctrlKey || store.touchMode) {
      event.preventDefault();
      // A first Shift-click ranges from the task that is open or has the key focus.
      if (event.shiftKey && !store.anchor) {
        const from = useTaskKeyFocusStore.getState().focusedId ?? useTaskUiStore.getState().selectedTaskId;
        if (from && from !== id) store.select(taskRef(from));
      }
      store.handleItemClick(taskRef(id), event);
      return true;
    }
    store.clearSelection();
    return false;
  }, []);

  const openMenu = menu.open;
  const onContextMenu = useCallback(
    (id: string, event: MouseEvent) => {
      event.preventDefault();
      openMenu(id, { x: event.clientX, y: event.clientY });
    },
    [openMenu],
  );

  const dragIds = useCallback((id: string) => {
    const selected = Object.values(useSelectionStore.getState().selected).filter((ref) => ref.type === 'task');
    return selected.some((ref) => ref.id === id) ? selected.map((ref) => ref.id) : [id];
  }, []);

  const onDropOnGroup = useCallback(
    (taskId: string, groupKey: string) => {
      const { tasksById, updateTask } = useTasksStore.getState();
      const task = tasksById[taskId];
      if (!task) return;
      const updates = computeTaskDropUpdates(task, groupKey, view.groupBy, today, upcoming);
      if (updates) updateTask(taskId, updates);
    },
    [view.groupBy, today, upcoming],
  );

  const shared = {
    groups,
    groupBy: view.groupBy,
    upcoming,
    today,
    lists: listsById,
    showList,
    openTaskId,
    selectedIds,
    onOpen: openTaskInPanel,
    onToggle: toggleTask,
    onSelectClick,
    onContextMenu,
    onAddToGroup: (group: TaskGroup) => useTaskUiStore.getState().openCreate({ ...createDefaults, ...groupCreateDefaults(group.key, view.groupBy, today, upcoming) }),
    dragIds,
  };

  if (find.trim() !== '' && tasks.length === 0 && allTasks.length > 0) {
    return (
      <div data-testid="find-empty" className="flex flex-col items-center gap-2 px-6 py-16 text-center">
        <p className="text-[15px] font-medium text-[var(--ink)]">No task matches “{find.trim()}”</p>
        <button type="button" onClick={() => useTaskFindStore.getState().setQuery('')} className="mt-2 h-9 rounded-full border border-[var(--line-2)] px-4 text-sm font-medium text-[var(--ink)] hover:bg-[var(--paper-3)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          Clear find
        </button>
      </div>
    );
  }
  if (tasks.length === 0 && !(view.groupBy === 'section' && sections.length > 0)) {
    // Before the device has its tasks, an empty list is only not-known-yet: nothing is said, and the room is held, so the empty state never flashes and the rows do not move things when they arrive.
    return loaded ? <>{empty}</> : <div data-testid="tasks-loading" aria-busy="true" className="min-h-[40vh]" />;
  }

  return (
    <>
      {view.mode === 'board' ? (
        <KanbanView {...shared} members={members} onDropOnGroup={onDropOnGroup} onReorder={(ids) => useTasksStore.getState().setTasksOrder(ids)} />
      ) : (
        <TaskList {...shared} resetKey={selectionKey} onDropOnGroup={onDropOnGroup} onReorder={(ids) => useTasksStore.getState().setTasksOrder(ids)} />
      )}
      {/* The selection pill floats over the foot of the list: room for it, so the last rows can be scrolled clear of it. */}
      {view.mode !== 'board' && selectedIds.size > 0 ? <div aria-hidden="true" data-testid="pill-room" className="h-12 flex-shrink-0" /> : null}
      {menu.element}
      <BulkTaskPicker />
      <TaskSelectionPill ids={[...selectedIds]} />
    </>
  );
}
