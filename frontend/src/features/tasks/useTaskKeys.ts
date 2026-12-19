/**
 * @file useTaskKeys.ts
 * @description The keyboard of the task views. j/k and the arrows move the focus between the rows of the region (`data-task-keys`): the row draws its ring and its title button takes the real focus, so assistive technology announces the task, Enter or E opens, X or Space ticks the row in place (the keyboard stays on it while it lingers, a second X takes it back, and moves to the row that takes its place when it leaves; keyRows.ts), T / Shift+T / W set the due date, D picks one, M moves, 1/2/3 set the priority, # and @ tag and assign, Delete or Cmd/Ctrl+Backspace deletes (plain Backspace does nothing). Shift with the arrows or J/K selects a range from the row the keys started on; Escape lets it go, and with nothing selected closes the open task's panel (focus back on its row). Each acts on the selection when the focused row is in it. Nothing fires while typing in a field or editor, with a menu or dialog open, from the side panel, or when the key press is on a control outside the rows (a button, a link, the tree; Enter and Space keep their own meaning there). On blank space of the view (the stage, after a click in a margin) the keys work, and J with no row on the keyboard starts at the first row. Cmd/Ctrl+Z undoes the last task action (`useTaskUndoKey`, also used by views without rows).
 * Used by: the task collection, the Today view.
 */
import { useEffect } from 'react';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { useTaskBulkStore } from '@/stores/taskBulkStore';
import { useTaskKeyFocusStore } from '@/stores/taskKeyFocusStore';
import { openTaskInPanel, useTaskUiStore } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import { undoLastTaskAction } from '@/stores/tasksUndo';
import { dueMessage, quickDay, taskCount } from './bulkEdits';
import { focusTaskRow, tickRow, visibleIds } from './keyRows';
import { taskKeyAction } from './taskKeys';

const CONTROLS = 'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="treeitem"], [role="option"], [role="checkbox"], [role="switch"], [role="slider"]';
const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.closest(EDITABLE) !== null);
}

function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]') !== null;
}

/** The tasks an action on `id` covers: the selection when the row is in it. */
export function tasksFor(id: string): string[] {
  const selected = useSelectionStore.getState().getSelected().filter((ref) => ref.type === 'task').map((ref) => ref.id);
  return selected.includes(id) ? selected : [id];
}

/** The key landed on the title button of the row the keyboard is on: the row's keys apply (Space completes there, as on the row). */
/** A key press on something that is not the task rows nor blank space of the view: a control, the side panel, a dialog. */
function elsewhere(target: HTMLElement): boolean {
  if (target === document.body || target.closest('[data-task-keys]')) return false;
  if (target.closest('[data-testid="side-panel"], [role="dialog"]')) return true;
  return target.closest(CONTROLS) !== null;
}

function onFocusedRow(target: HTMLElement | null, focusedId: string | null): boolean {
  return target !== null && focusedId !== null && target.matches('[data-task-open]') && target.closest<HTMLElement>('[data-task-id]')?.dataset.taskId === focusedId;
}

function rowAnchor(id: string): PanelAnchor {
  const row = document.querySelector(`[data-task-keys] [data-task-id="${CSS.escape(id)}"]`);
  return row ? anchorOf(row) : { x: window.innerWidth / 2, y: window.innerHeight / 3 };
}

function dueTo(ids: string[], iso: string): void {
  // The selection stays (like the bulk bar's pickers) until Escape.
  useTasksStore.getState().patchTasks(ids, { dueDate: iso }, dueMessage(ids, iso));
}

/** Cmd/Ctrl+Z undoes the last task action, anywhere but in a field. */
export function useTaskUndoKey(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'z' || event.shiftKey || event.altKey || !(event.metaKey || event.ctrlKey) || event.defaultPrevented) return;
      if (isTyping(event.target) || modalOpen()) return;
      if (undoLastTaskAction()) event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}

/**
 * Escape closes the open task's panel from anywhere in Tasks (the row's button included), and the focus goes back to the
 * task's row. It is not a "closed on purpose" (the panel's own button is): the next task opens in the panel again.
 */
function closeTaskPanel(id: string): void {
  useNavigationStore.setState({ sidePanelOpen: false });
  useTaskUiStore.getState().selectTask(null);
  focusTaskRow(id);
}

/** Ctrl/Cmd+A selects every visible task; Escape lets go of the selection (it stays through bulk changes until then). */
export function useTaskSelectionKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || isTyping(event.target) || modalOpen()) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const store = useSelectionStore.getState();
      if (event.key.toLowerCase() === 'a' && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
        // Select all only from the task rows (or the page itself): elsewhere the key keeps its own meaning.
        if (target !== null && target !== document.body && !target.closest('[data-task-keys]')) return;
        if (visibleIds().length === 0) return;
        event.preventDefault();
        store.selectAll();
      } else if (event.key === 'Escape' && Object.keys(store.selected).length > 0) {
        event.preventDefault();
        store.clearSelection();
      } else if (event.key === 'Escape') {
        const open = useTaskUiStore.getState().selectedTaskId;
        if (!open || !useNavigationStore.getState().sidePanelOpen) return;
        event.preventDefault();
        closeTaskPanel(open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}

export function useTaskKeys(): void {
  useTaskUndoKey();
  useTaskSelectionKeys();
  useEffect(() => {
    const focus = useTaskKeyFocusStore.getState();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.defaultPrevented) return;
      const action = taskKeyAction(event.key, event.shiftKey, event.metaKey || event.ctrlKey);
      if (!action || isTyping(event.target) || modalOpen()) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      // On a button or link the key keeps its own meaning (Enter opens a title, Space ticks a circle); the arrows and letters still move.
      const onControl = target !== null && target !== document.body && target.closest('button, a, [role="button"], [role="menuitem"]') !== null;
      if (onControl && !onFocusedRow(target, useTaskKeyFocusStore.getState().focusedId) && (action === 'open' || action === 'complete') && (event.key === 'Enter' || event.key === ' ')) return;
      // Focus on a control elsewhere (the side panel, the rail, a button of the header): leave the key alone. On blank space of the view (the stage after a click in a margin) the keys work.
      if (target !== null && elsewhere(target)) return;
      const ids = visibleIds();
      if (ids.length === 0) return;
      const current = useTaskKeyFocusStore.getState().focusedId;
      const at = current ? ids.indexOf(current) : -1;

      if (action === 'down' || action === 'up') {
        const start = at >= 0 ? at : ids.indexOf(useTaskUiStore.getState().selectedTaskId ?? '');
        const next = start < 0 ? (action === 'down' ? 0 : ids.length - 1) : Math.min(ids.length - 1, Math.max(0, start + (action === 'down' ? 1 : -1)));
        const id = ids[next];
        if (!id) return;
        event.preventDefault();
        // Shift extends a range from the anchor (the row the keyboard was on, or the last one selected) to the new row.
        if (event.shiftKey) {
          const selection = useSelectionStore.getState();
          const anchorId = selection.anchor?.type === 'task' && Object.keys(selection.selected).length > 0 && ids.includes(selection.anchor.id) ? selection.anchor.id : (current ?? ids[start < 0 ? next : start] ?? id);
          const from = ids.indexOf(anchorId);
          if (Object.keys(selection.selected).length === 0 || selection.anchor?.id !== anchorId) selection.select({ type: 'task', id: anchorId });
          selection.setSelection(ids.slice(Math.min(from, next), Math.max(from, next) + 1).map((taskId) => ({ type: 'task' as const, id: taskId })));
        }
        focusTaskRow(id);
        return;
      }

      if (!current || at < 0) return;
      const covered = tasksFor(current);
      const store = useTasksStore.getState();
      // After a task leaves the list, the focus goes to the row that took its place.
      const settle = () => {
        const after = ids.filter((id) => !covered.includes(id));
        const firstGone = Math.min(...covered.map((id) => ids.indexOf(id)).filter((i) => i >= 0));
        focusTaskRow(after[Math.min(firstGone, after.length - 1)] ?? null);
      };
      event.preventDefault();
      switch (action) {
        case 'open':
          openTaskInPanel(current);
          break;
        case 'complete':
          useSelectionStore.getState().clearSelection();
          if (covered.length > 1) {
            store.toggleCompleteTasks(covered);
            settle();
          } else if (!tickRow(current)) {
            store.toggleComplete(current);
            settle();
          }
          // One row ticks in place, as its circle does: the keyboard stays on it while it lingers (X again takes it back), and goes to the row that takes its place when it leaves (keyRows).
          break;
        case 'delete':
          if (covered.length > 1) store.deleteTasks(covered);
          else store.deleteTask(current);
          useSelectionStore.getState().clearSelection();
          settle();
          break;
        case 'today':
          dueTo(covered, quickDay('today'));
          break;
        case 'tomorrow':
          dueTo(covered, quickDay('tomorrow'));
          break;
        case 'nextWeek':
          dueTo(covered, quickDay('nextWeek'));
          break;
        case 'pickDate':
          useTaskBulkStore.getState().show('due', covered, rowAnchor(current));
          break;
        case 'tag':
          useTaskBulkStore.getState().show('tag', covered, rowAnchor(current));
          break;
        case 'assign':
          useTaskBulkStore.getState().show('assignee', covered, rowAnchor(current));
          break;
        case 'move':
          useDestinationPickerStore.getState().requestTasks(covered);
          break;
        case 'high':
        case 'medium':
        case 'low': {
          const priority = action === 'high' ? 'High' : action === 'medium' ? 'Medium' : 'Low';
          store.patchTasks(covered, { priority }, `Priority ${priority.toLowerCase()} for ${taskCount(covered.length)}`);
          break;
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      focus.setFocused(null);
    };
  }, []);
}
