/**
 * @file useTaskDnd.ts
 * @description Drag-and-drop for tasks: `taskDragProps` makes a row or card a drag source, and `useTaskListDropTarget` makes a list row (the Tasks pane) accept dropped tasks, which moves them to that list.
 * Based on planneer@a73f6b2:frontend/src/hooks/useTreeDragAndDrop.ts and hooks/dragUtils.ts
 *
 * A task drag is separate from an item drag (`useItemDnd`): the targets are `.dtasks` files, not folders, and the drop is
 * an update of each task's `list`. Used by: the task rows and cards, the Tasks pane.
 */
import type { DragEvent } from 'react';
import { answerDrop, liftCard } from './dragLayer';
import { useTaskDragStore, TASKS_DRAG_TYPE } from '@/stores/taskDragStore';
import { useTasksStore } from '@/stores/tasksStore';

/** Props to spread on the element that is dragged. */
export interface TaskDragProps {
  draggable: true;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
}

/** Makes an element a drag source for these tasks (the whole selection when the task is part of it). */
export function taskDragProps(ids: () => string[]): TaskDragProps {
  return {
    draggable: true,
    onDragStart: (event) => {
      const dragged = ids();
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(TASKS_DRAG_TYPE, JSON.stringify(dragged));
      event.dataTransfer.setData('text/plain', dragged.map((id) => useTasksStore.getState().tasksById[id]?.title ?? '').join('\n'));
      liftCard(event, dragged.map((id) => useTasksStore.getState().tasksById[id]?.title ?? ''));
      useTaskDragStore.getState().start(dragged);
    },
    onDragEnd: () => useTaskDragStore.getState().end(),
  };
}

/** Whether a drag carries tasks. */
function isTaskDrag(event: DragEvent): boolean {
  return event.dataTransfer.types.includes(TASKS_DRAG_TYPE);
}

export interface TaskListDropProps {
  onDragEnter: (event: DragEvent) => void;
  onDragOver: (event: DragEvent) => void;
  onDragLeave: (event: DragEvent) => void;
  onDrop: (event: DragEvent) => void;
}

/**
 * Makes a list row a drop target. Pass null for a row that takes no tasks. `hovered` is true while a task drag is over it.
 */
export function useTaskListDropTarget(listId: string | null, listName: string): TaskListDropProps & { hovered: boolean } {
  const hovered = useTaskDragStore((s) => listId !== null && s.overList === listId);

  const over = (event: DragEvent) => {
    if (listId === null || !isTaskDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    useTaskDragStore.getState().setOverList(listId);
  };

  const leave = (event: DragEvent) => {
    if (event.relatedTarget instanceof Node && event.currentTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    const store = useTaskDragStore.getState();
    if (store.overList === listId) store.setOverList(null);
  };

  const drop = (event: DragEvent) => {
    if (listId === null || !isTaskDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const ids = useTaskDragStore.getState().ids;
    useTaskDragStore.getState().end();
    if (ids.length === 0) return;
    const { tasksById, moveTasksToList } = useTasksStore.getState();
    const moving = ids.filter((id) => tasksById[id] && tasksById[id].list !== listId);
    if (moving.length === 0) return;
    answerDrop(event, moving.length);
    moveTasksToList(moving, listId, undefined, listName);
  };

  return { onDragEnter: over, onDragOver: over, onDragLeave: leave, onDrop: drop, hovered };
}
