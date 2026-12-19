/**
 * @file BoardCard.tsx
 * @description One task as a card in a board column: an optional 96 px cover (the first linked image), the priority ring and the title, then a quiet line of the due date (with its time) in a pill, a subtask ring with "1/3", tags, and the assignee's avatar at the end. A done card is faded and struck. Picked up, the card lifts: the drag image is the card at scale 1.02 with the float shadow, and the card stays behind dimmed while a dashed gap shows where it will land.
 *
 * The card is a real list item with a title button, a check and a context menu, like a row, and takes the same selection and drag props.
 * Used by: the board mode of the task views.
 */
import { memo, type DragEvent, type MouseEvent } from 'react';
import dayjs from 'dayjs';
import { Avatar } from '@/items/ui/Avatar';
import { TagBadge } from '@/items/ui/TagBadge';
import { useItemsStore } from '@/stores/itemsStore';
import { useTaskDragStore } from '@/stores/taskDragStore';
import { Thumb } from '@/items/children/Thumb';
import type { Member } from '@/api/membersApi';
import { coverOf } from './boardCover';
import { formatMinutes } from '@/lib/taskTime';
import { useCompletionFlow, useFoldingRow } from './today/useCompletionFlow';
import type { Task } from './types';
import { dueLabel } from '@/lib/dueLabel';
import { ProgressRing } from './ui/ProgressRing';
import { TaskCheckbox } from './ui/TaskCheckbox';
import { visibleTags } from './ui/repeatLabel';

export interface BoardCardProps {
  task: Task;
  open?: boolean;
  selected?: boolean;
  /** Being dragged: the card stays behind, dimmed. */
  dragging?: boolean;
  /** The assignee, when the members are known. */
  assignee?: Member | undefined;
  dataDue?: string | undefined;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
  onSelectClick?: (id: string, event: MouseEvent) => boolean;
  onContextMenu?: (id: string, event: MouseEvent) => void;
  dragProps?: { draggable: boolean; onDragStart: (event: DragEvent) => void; onDragEnd: () => void };
  dropProps?: { onDragOver: (event: DragEvent) => void; onDrop: (event: DragEvent) => void };
}

/** Makes the drag image the lifted card: a copy at scale 1.02 with the float shadow, placed off screen for the browser to snapshot. */
function liftDragImage(event: DragEvent): void {
  const card = event.currentTarget;
  if (!(card instanceof HTMLElement)) return;
  const ghost = card.cloneNode(true);
  if (!(ghost instanceof HTMLElement)) return;
  Object.assign(ghost.style, { position: 'fixed', top: '-1000px', left: '0', width: `${card.offsetWidth}px`, transform: 'scale(1.02)', boxShadow: 'var(--shadow-float)', opacity: '1' });
  document.body.appendChild(ghost);
  const rect = card.getBoundingClientRect();
  event.dataTransfer.setDragImage(ghost, event.clientX - rect.left, event.clientY - rect.top);
  window.setTimeout(() => ghost.remove(), 0);
}

/** The due pill: attention (late or today) in the coral ink, the rest quiet. */
function DuePill({ task }: { task: Task }) {
  if (!task.dueDate) return null;
  const attention = !task.completed && dayjs(task.dueDate).startOf('day').diff(dayjs().startOf('day'), 'day') <= 0;
  const late = attention && dayjs(task.dueDate).isBefore(dayjs(), 'day');
  const label = late ? 'Overdue' : dueLabel(task.dueDate);
  return (
    <span data-testid="due-badge" className={`rounded-full px-2 py-0.5 text-xs font-semibold ${attention ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'bg-[var(--paper-3)] text-[var(--ink-2)]'}`}>
      {label}
      {task.dueTime === undefined ? '' : ` ${formatMinutes(task.dueTime)}`}
    </span>
  );
}

export const BoardCard = memo(function BoardCard({ task, open = false, selected = false, dragging = false, assignee, dataDue, onOpen, onToggle, onSelectClick, onContextMenu, dragProps, dropProps }: BoardCardProps) {
  const subtasks = task.subtasks ?? [];
  const subDone = subtasks.filter((s) => s.completed).length;
  const { shown: tags, more } = visibleTags(task.tag, 2);
  const cover = useItemsStore((s) => coverOf(task, s.byId));
  const flow = useCompletionFlow(() => onToggle(task.id));
  const card = useFoldingRow<HTMLLIElement>(flow.phase);
  const playing = flow.phase !== 'idle';
  const struck = task.completed || flow.phase === 'holding' || flow.phase === 'folding';
  const highlighted = open || selected;
  const hasMeta = Boolean(task.dueDate) || subtasks.length > 0 || tags.length > 0;
  const avatar = task.assignee ? <Avatar userId={task.assignee} name={assignee?.name ?? ''} size="md" label={assignee?.name ? `Assigned to ${assignee.name}` : 'Assigned'} /> : null;

  const onCheck = () => {
    if (task.completed) onToggle(task.id);
    else if (playing) flow.cancel();
    else flow.start();
  };

  return (
    <li
      ref={card}
      data-testid="task-row"
      data-task-id={task.id}
      data-due={dataDue ?? ''}
      aria-current={open ? 'true' : undefined}
      onContextMenu={onContextMenu ? (event) => onContextMenu(task.id, event) : undefined}
      {...dragProps}
      onDragStart={dragProps ? (event) => { dragProps.onDragStart(event); if (useTaskDragStore.getState().ids.length <= 1) liftDragImage(event); } : undefined}
      {...dropProps}
      className={`group relative flex flex-col gap-2 overflow-hidden rounded-[14px] border bg-[var(--paper)] p-3 shadow-[var(--shadow-pill)] transition-[opacity,box-shadow] duration-[var(--dur-quick)] ${playing ? 'task-row-fold' : ''} ${
        highlighted ? 'border-[var(--coral-line)] bg-[var(--coral-soft)]' : 'border-[var(--line)] hover:shadow-[var(--shadow-card)]'
      } ${task.completed && !playing ? 'opacity-60' : ''} ${dragging ? 'opacity-40' : ''}`}
    >
      {cover ? (
        <div data-testid="board-cover" className="relative -mx-3 -mt-3 h-24 overflow-hidden bg-[var(--paper-3)]">
          <Thumb item={cover} size="m" />
        </div>
      ) : null}
      <div className="flex items-start gap-2.5">
        <TaskCheckbox completed={task.completed} completing={playing} priority={task.priority} onChange={onCheck} label={task.completed ? `Mark “${task.title}” not done` : `Complete “${task.title}”`} className="mt-px" />
        <button
          type="button"
          onClick={(event) => {
            if (onSelectClick?.(task.id, event)) return;
            onOpen(task.id);
          }}
          className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <span className={`block text-sm font-medium leading-[19px] ${struck ? 'text-[var(--ink-3)] line-through' : 'text-[var(--ink)]'}`}>{task.title}</span>
        </button>
        {/* A card with nothing else to say puts the assignee beside the title, not on a line of its own. */}
        {task.assignee && !hasMeta ? avatar : null}
      </div>
      {hasMeta ? (
      <div className="flex min-h-[22px] flex-wrap items-center gap-x-2 gap-y-1">
        <DuePill task={task} />
        {subtasks.length > 0 ? (
          <span className="inline-flex items-center gap-1 text-xs text-[var(--ink-2)]" title={`${subDone} of ${subtasks.length} subtasks done`}>
            <ProgressRing done={subDone} total={subtasks.length} size={13} stroke={2.5} />
            <span className="tabular-nums">
              {subDone}/{subtasks.length}
            </span>
          </span>
        ) : null}
        {tags.map((tag) => (
          <TagBadge key={tag} tag={tag} className="font-semibold" />
        ))}
        {more > 0 ? <span className="text-xs text-[var(--ink-2)]">+{more}</span> : null}
        <span className="flex-1" />
        {task.assignee ? avatar : null}
      </div>
      ) : null}
    </li>
  );
});
