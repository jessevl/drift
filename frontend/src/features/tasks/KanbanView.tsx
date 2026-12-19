/**
 * @file KanbanView.tsx
 * @description The board mode of the task views: one full-height column per group (date, priority, list, section or tag) on a quiet panel, each with its name and count, the tasks as cards (`BoardCard`) and a quiet "Add task" row at the bottom. Dragging a card to another column changes the property the columns stand for; while it hovers, a dashed gap opens where it will land. Sections keep their empty columns so a card can be dropped anywhere.
 * Ported from planneer@a73f6b2:frontend/src/components/tasks/KanbanView.tsx
 *
 * Columns scroll sideways with arrow buttons on desktop.
 * Used by: the tasks landing and the task list view.
 */
import { Fragment, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { ChevronLeft, ChevronRight, Plus } from '@/items/icons/lucide';
import type { Dayjs } from 'dayjs';
import { useHorizontalScrollArrows } from '@frameer/hooks/useHorizontalScrollArrows';
import type { Member } from '@/api/membersApi';
import { answerDrop } from '@/items/dnd/dragLayer';
import { taskDragProps } from '@/items/dnd/useTaskDnd';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { dayOfGroupKey, getDateGroupSubtitle, type DateGroupKey } from '@/lib/dateGroups';
import type { TaskGroup } from '@/stores/selectors/tasks';
import { TASKS_DRAG_TYPE, useTaskDragStore } from '@/stores/taskDragStore';
import { BoardCard } from './BoardCard';
import { reorderedIds, rowDropPosition, type DropPosition } from './reorder';
import { sectionTintStyle } from './sectionTint';
import type { GroupBy } from './viewConfig';
import { strokeOf } from '@frameer/lib/hues';

interface KanbanViewProps {
  groups: readonly TaskGroup[];
  groupBy: GroupBy;
  upcoming?: boolean;
  today: Dayjs;
  openTaskId: string | null;
  selectedIds: ReadonlySet<string>;
  /** The workspace's members by user id, for the assignee avatars. */
  members: ReadonlyMap<string, Member>;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
  onSelectClick: (id: string, event: MouseEvent) => boolean;
  onContextMenu: (id: string, event: MouseEvent) => void;
  onAddToGroup?: (group: TaskGroup) => void;
  onDropOnGroup: (taskId: string, groupKey: string) => void;
  onReorder: (orderedIds: string[]) => void;
  dragIds: (taskId: string) => string[];
}

function isTaskDrag(event: DragEvent): boolean {
  return event.dataTransfer.types.includes(TASKS_DRAG_TYPE);
}

/** The gap that opens where a dragged card will land. */
function Gap() {
  return <li aria-hidden="true" data-testid="board-gap" className="h-[92px] flex-shrink-0 rounded-[14px] border-2 border-dashed border-[var(--coral-line)] bg-[var(--coral-soft)]" />;
}

export function KanbanView({ groups, groupBy, upcoming = false, today, openTaskId, selectedIds, members, onOpen, onToggle, onSelectClick, onContextMenu, onAddToGroup, onDropOnGroup, onReorder, dragIds }: KanbanViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const { canScrollLeft, canScrollRight, handleScrollBy } = useHorizontalScrollArrows(scroller);
  const [overGroup, setOverGroup] = useState<string | null>(null);
  const [overRow, setOverRow] = useState<{ id: string; position: DropPosition } | null>(null);
  const draggingIds = useTaskDragStore((s) => s.ids);

  const endDrag = () => {
    setOverGroup(null);
    setOverRow(null);
    useTaskDragStore.getState().end();
  };

  return (
    <div className="relative">
      {canScrollLeft ? (
        <button type="button" aria-label="Scroll left" onClick={() => handleScrollBy('left')} className="absolute left-1 top-1/3 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--line-2)] bg-[var(--paper)] text-[var(--ink-2)] shadow-[var(--shadow-pill)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          <ChevronLeft className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : null}
      <div ref={scroller} className="flex min-h-[max(20rem,calc(100dvh-15rem))] items-stretch gap-3.5 overflow-x-auto pb-4">
        {groups.map((group) => {
          const subtitle = groupBy === 'date' ? getDateGroupSubtitle(group.key as DateGroupKey, today, upcoming) : null;
          const over = overGroup === group.key && draggingIds.length > 0;
          const rowHere = overRow && group.tasks.some((t) => t.id === overRow.id) ? overRow : null;
          const dot = strokeOf(group.color);
          return (
            <section
              key={group.key}
              aria-label={group.label}
              data-testid="board-column"
              // Entering a new element (the gap opens under the pointer) must accept at once, or a drop before the next dragover finds no target.
              onDragEnter={(event) => {
                if (isTaskDrag(event)) event.preventDefault();
              }}
              onDragOver={(event) => {
                if (!isTaskDrag(event)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setOverGroup(group.key);
                // Over the column but not over a card or the gap (the empty space): the gap goes to the end. The gap itself keeps its place, or it would flicker as the cards move under the pointer.
                if (!(event.target instanceof Element && event.target.closest('[data-testid="task-row"], [data-testid="board-gap"]'))) setOverRow(null);
              }}
              onDragLeave={(event) => {
                // The gap moves cards under the pointer, which makes the browser report a leave with no `relatedTarget`: only the pointer's position says the column was really left.
                const box = event.currentTarget.getBoundingClientRect();
                const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
                if (!inside) setOverGroup((current) => (current === group.key ? null : current));
              }}
              onDrop={(event) => {
                if (!isTaskDrag(event)) return;
                event.preventDefault();
                const ids = useTaskDragStore.getState().ids;
                const row = overRow;
                endDrag();
                answerDrop(event, ids.length);
                const dragged = ids[0];
                if (row && dragged && group.tasks.some((t) => t.id === row.id) && group.tasks.some((t) => t.id === dragged)) {
                  onReorder(reorderedIds(group.tasks.map((t) => t.id), dragged, row.id, row.position));
                  return;
                }
                for (const id of ids) onDropOnGroup(id, group.key);
              }}
              style={sectionTintStyle(group.color)}
              className={`flex w-72 flex-shrink-0 flex-col gap-2 rounded-[18px] bg-[var(--paper-2)] p-2.5 ${over ? 'shadow-[inset_0_0_0_2px_var(--coral-line)]' : 'shadow-[inset_0_0_0_1px_var(--line)]'}`}
            >
              <div className="flex items-center gap-2 px-1.5 pb-0.5 pt-1">
                <span className="h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: dot ?? 'var(--line-2)' }} aria-hidden="true" />
                <h2 className={`text-[13.5px] font-[650] [word-spacing:0.14em] ${groupBy === 'date' && group.key === 'overdue' ? 'text-[var(--coral-ink)]' : 'text-[var(--ink)]'}`}>{group.label}</h2>
                <span className="text-[12.5px] tabular-nums text-[var(--ink-2)]" data-testid="board-count">
                  {group.tasks.length}
                </span>
                {subtitle ? <span className="min-w-0 truncate text-[12.5px] text-[var(--ink-2)]">{subtitle}</span> : null}
              </div>
              <ul aria-label={group.label} className="flex flex-col gap-2">
                {group.tasks.map((task) => (
                  <Fragment key={task.id}>
                    {over && rowHere?.id === task.id && rowHere.position === 'before' ? <Gap /> : null}
                    <BoardCard
                      task={task}
                      open={openTaskId === task.id}
                      selected={selectedIds.has(task.id)}
                      dragging={draggingIds.includes(task.id)}
                      assignee={task.assignee ? members.get(task.assignee) : undefined}
                      dataDue={task.dueDate}
                      onOpen={onOpen}
                      onToggle={onToggle}
                      onSelectClick={onSelectClick}
                      onContextMenu={onContextMenu}
                      dragProps={taskDragProps(() => dragIds(task.id))}
                      dropProps={{
                        onDragOver: (event) => {
                          if (!isTaskDrag(event)) return;
                          event.preventDefault();
                          setOverRow({ id: task.id, position: rowDropPosition(event) });
                        },
                        onDrop: () => undefined,
                      }}
                    />
                    {over && rowHere?.id === task.id && rowHere.position === 'after' ? <Gap /> : null}
                  </Fragment>
                ))}
                {over && !rowHere ? <Gap /> : null}
              </ul>
              {group.tasks.length === 0 && !over ? (
                <EmptyState kind="tasks" size="compact" title={groupBy === 'date' && dayOfGroupKey(group.key) ? `${group.label} is free` : 'Nothing here'}>
                  Drag a task here
                </EmptyState>
              ) : null}
              {onAddToGroup ? (
                <button
                  type="button"
                  aria-label={`Add task to ${group.label}`}
                  onClick={() => onAddToGroup(group)}
                  className="flex h-9 items-center gap-2 rounded-[var(--radius-tree)] px-2.5 text-[13.5px] max-md:h-11 text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
                >
                  <Plus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                  Add task
                </button>
              ) : null}
            </section>
          );
        })}
      </div>
      {canScrollRight ? (
        <button type="button" aria-label="Scroll right" onClick={() => handleScrollBy('right')} className="absolute right-1 top-1/3 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--line-2)] bg-[var(--paper)] text-[var(--ink-2)] shadow-[var(--shadow-pill)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          <ChevronRight className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
