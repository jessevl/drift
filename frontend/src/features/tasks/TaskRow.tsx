/**
 * @file TaskRow.tsx
 * @description One task in a list: a priority circle, the title at 14.5 px, and a quiet line of details (due date, repeat, subtasks, tags and the list as a small glyph with muted text). Rows sit in one container with hairline separators, not one card each. The title opens the task in the side panel; the row is selectable, draggable and has a context menu.
 * Ported from planneer@a73f6b2:frontend/src/components/tasks/TaskRow.tsx
 *
 * Selection is a coral-soft row. The title is a real button so the row works from the keyboard.
 * A task someone else completed keeps its row for a moment, struck, with a small mark naming who ("✓ Sam"), then it folds away (remoteLeaveStore).
 * Used by: TaskList, the task embed, the Today preview.
 */
import { memo, useMemo, type DragEvent, type MouseEvent } from 'react';
import { taskDragProps } from '@/items/dnd/useTaskDnd';
import type { Item } from '@/items/types';
import type { Task } from './types';
import { TaskMeta } from './TaskMeta';
import { useCompletionFlow, useFoldingRow } from './today/useCompletionFlow';
import { useKeyRow } from './keyRows';
import { announceCompletion, dropAnnouncement } from '@/stores/tasksStore';
import { useTaskKeyFocusStore } from '@/stores/taskKeyFocusStore';
import { useRemoteLeaveStore } from '@/stores/remoteLeaveStore';
import { useTaskChangesStore } from '@/stores/taskChangesStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { Check, Trash2 } from '@/items/icons/lucide';
import { useTasksStore } from '@/stores/tasksStore';
import { useTaskSwipe } from './useTaskSwipe';
import { TaskCheckbox } from './ui/TaskCheckbox';

export interface TaskRowProps {
  task: Task;
  /** The list the task is in, shown at the end of the details line. */
  list?: Item | undefined;
  /** The group already names the task's day: the details show only its time. */
  sameDay?: boolean;
  /** The task whose details are open in the side panel. */
  open?: boolean;
  /** Part of a multiple selection. */
  selected?: boolean;
  /** Draws a hairline under the row (every row but the last). */
  separator?: boolean;
  /** For the Upcoming strip: marks the row to scroll to. */
  dataDue?: string | undefined;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
  /** Pointer click on the row with its modifiers (Cmd/Ctrl/Shift select). Return true when it was handled as a selection. */
  onSelectClick?: (id: string, event: MouseEvent) => boolean;
  onContextMenu?: (id: string, event: MouseEvent) => void;
  dragProps?: { draggable: boolean; onDragStart: (event: DragEvent) => void; onDragEnd: () => void };
  /** Dropping another task on this row (reordering). */
  dropProps?: { onDragOver: (event: DragEvent) => void; onDrop: (event: DragEvent) => void };
  /** The ids a drag of this row carries (the selection when the row is in it). A stable function, unlike `dragProps`, keeps the memoised row from drawing again on every change elsewhere in the list. */
  dragIds?: (id: string) => string[];
  /** A dragged task over this row (stable, like `dragIds`), instead of `dropProps`. */
  onRowDragOver?: (id: string, event: DragEvent) => void;
  /** Where a dragged task would land relative to this row: draws the coral line. */
  dropMark?: 'before' | 'after' | undefined;
  /** Far down the list: the row skips layout and paint until it is near the screen (the first rows are drawn at once, so the page does not shift as it opens). */
  lazy?: boolean;
}

export const TaskRow = memo(function TaskRow({ task, list, sameDay = false, open = false, selected = false, separator = true, dataDue, onOpen, onToggle, onSelectClick, onContextMenu, dragProps: dragOwn, dropProps: dropOwn, dragIds, onRowDragOver, dropMark, lazy = false }: TaskRowProps) {
  const taskId = task.id;
  const dragProps = useMemo(() => dragOwn ?? (dragIds ? taskDragProps(() => dragIds(taskId)) : undefined), [dragOwn, dragIds, taskId]);
  const dropProps = useMemo(() => dropOwn ?? (onRowDragOver ? { onDragOver: (event: DragEvent) => onRowDragOver(taskId, event), onDrop: () => undefined } : undefined), [dropOwn, onRowDragOver, taskId]);
  const highlighted = open || selected;
  const keyFocused = useTaskKeyFocusStore((s) => s.focusedId === task.id);
  const selecting = useSelectionStore((s) => s.selectionMode);
  // Ticking plays the completion frames first and completes the task when the row has folded away.
  const flow = useCompletionFlow(() => onToggle(task.id));
  // Completed elsewhere (Sam ticked it): the row stays struck with a mark naming who, then folds as a local tick does.
  const leave = useRemoteLeaveStore((s) => s.byTask[task.id]);
  const doneBy = useTaskChangesStore((s) => (leave ? s.byTask[task.id] : undefined));
  const row = useFoldingRow<HTMLLIElement>(flow.phase !== 'idle' ? flow.phase : (leave ?? 'idle'));
  const playing = flow.phase !== 'idle';
  const struck = task.completed || flow.phase === 'holding' || flow.phase === 'folding';

  const onCheck = () => {
    if (task.completed) onToggle(task.id);
    else if (playing) {
      flow.cancel();
      dropAnnouncement(task.id);
    } else {
      announceCompletion(task, flow.cancel);
      flow.start();
    }
  };
  // X on the row the keyboard is on ticks it as the circle does.
  useKeyRow(task.id, onCheck);

  // A finger swipe: right completes (or reopens), left deletes with Undo. Touch events only.
  const swipe = useTaskSwipe({ onComplete: onCheck, onDelete: () => useTasksStore.getState().deleteTask(task.id), enabled: !playing && !selecting });

  const onTitleClick = (event: MouseEvent) => {
    if (swipe.wasSwipe()) return;
    if (onSelectClick?.(task.id, event)) return;
    onOpen(task.id);
  };

  return (
    <li
      ref={row}
      data-testid="task-row"
      data-task-id={task.id}
      data-due={dataDue ?? ''}
      data-key-focus={keyFocused ? 'true' : undefined}
      aria-current={open ? 'true' : undefined}
      onContextMenu={onContextMenu ? (event) => onContextMenu(task.id, event) : undefined}
      {...dragProps}
      {...dropProps}
      className={`group relative [touch-action:pan-y] ${lazy ? '[content-visibility:auto] [contain-intrinsic-size:auto_64px]' : ''} ${swipe.dragging ? 'overflow-hidden' : ''} ${playing || leave ? 'task-row-fold' : ''} ${separator ? 'border-b border-[var(--line)]' : ''} ${highlighted ? 'bg-[var(--coral-soft)]' : 'hover:bg-[var(--hover)]'} ${keyFocused ? 'ring-2 ring-inset ring-[var(--coral-line)]' : ''}`}
      {...swipe.handlers}
    >
      {swipe.dragging ? (
        <div aria-hidden="true" data-testid="swipe-track" className="absolute inset-0 flex items-center justify-between px-5" style={{ background: swipe.dx > 0 ? 'var(--hue-green-fill)' : 'var(--hue-red-fill)', color: swipe.dx > 0 ? 'var(--hue-green-ink)' : 'var(--hue-red-ink)' }}>
          <span className={`flex items-center gap-2 text-[13px] font-semibold ${swipe.dx > 0 ? '' : 'invisible'}`}>
            <Check className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
            {task.completed ? 'Reopen' : 'Complete'}
          </span>
          <span className={`flex items-center gap-2 text-[13px] font-semibold ${swipe.dx < 0 ? '' : 'invisible'}`}>
            Delete
            <Trash2 className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
          </span>
        </div>
      ) : null}
      <div className="relative flex items-start gap-3 px-4 py-3" style={swipe.dragging || swipe.dx !== 0 ? { ...swipe.contentStyle, background: highlighted ? 'var(--coral-soft)' : 'var(--paper)' } : undefined}>
      {dropMark ? <span aria-hidden="true" className={`pointer-events-none absolute left-0 right-0 z-10 h-0.5 bg-[var(--coral)] ${dropMark === 'before' ? 'top-0' : 'bottom-0'}`} /> : null}
      <TaskCheckbox completed={task.completed} completing={playing} priority={task.priority} onChange={onCheck} label={task.completed ? `Mark “${task.title}” not done` : `Complete “${task.title}”`} className="mt-px" />
      <button
        type="button"
        data-task-open=""
        onClick={onTitleClick}
        // The row the keyboard is on draws one ring round the whole row; its title button holds the focus without a second one.
        className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] group-data-[key-focus=true]:focus-visible:ring-0"
      >
        <span className={`block text-[14.5px] font-[450] leading-[22px] ${struck ? 'text-[var(--ink-3)] line-through' : 'text-[var(--ink)]'}`}>{task.title}</span>
        <TaskMeta task={task} list={list} sameDay={sameDay} className="mt-[3px]" />
      </button>
      {leave ? (
        <span data-testid="remote-done" title={doneBy ? `${doneBy} completed it` : 'Completed elsewhere'} className="mt-0.5 inline-flex h-5 flex-none items-center gap-1 rounded-full bg-[var(--paper-2)] md:mr-7 px-2 text-[11.5px] font-medium text-[var(--ink-2)] shadow-[inset_0_0_0_1px_var(--line)]">
          <Check className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
          {doneBy ?? 'Done'}
        </span>
      ) : null}
      {/* The select box: on hover (always while something is selected), so picking several tasks does not need a modifier key. Shift extends a range. */}
      <button
        type="button"
        aria-pressed={selected}
        aria-label="Select this task"
        title={`Select “${task.title}”`}
        data-testid="task-select"
        onClick={(event) => {
          event.stopPropagation();
          const store = useSelectionStore.getState();
          if (event.shiftKey && store.anchor) store.handleItemClick({ type: 'task', id: task.id }, event);
          else store.toggle({ type: 'task', id: task.id });
        }}
        className={`absolute right-3 top-3.5 flex h-5 w-5 items-center justify-center rounded-[6px] border outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${selected ? 'border-[var(--coral)] bg-[var(--coral)] text-white opacity-100' : `border-[var(--line-2)] bg-[var(--paper)] ${selecting ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 [@media(hover:none)]:hidden'}`}`}
      >
        {selected ? <Check className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" /> : null}
      </button>
      </div>
    </li>
  );
});
