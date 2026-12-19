/**
 * @file TaskList.tsx
 * @description The list mode of the task views: one section per group (date, priority, list, section or tag) with a header (chevron, kicker, count, and a + to add a task to the group) above a single bordered container whose rows are separated by hairlines. Overdue's kicker is in `--coral-ink`. A row leaves out what its group already says (`groupNames`: the day of a day group, the list of a list group). Dragging a task onto a group changes its date, priority, list, section or tag; dropping it on a row places it there.
 * Ported from planneer@a73f6b2:frontend/src/components/tasks/TaskList.tsx
 *
 * The old list also tracked the topmost visible row with an IntersectionObserver to highlight a day of the Upcoming
 * strip; choosing a day in the strip scrolls to it now, which needs no observer.
 * Used by: the tasks landing and the task list view.
 */
import { useCallback, useEffect, useMemo, useState, type DragEvent, type MouseEvent } from 'react';
import type { Dayjs } from 'dayjs';
import { answerDrop } from '@/items/dnd/dragLayer';
import { dayOfGroupKey } from '@/lib/dateGroups';
import type { Item } from '@/items/types';
import { TASKS_DRAG_TYPE, useTaskDragStore } from '@/stores/taskDragStore';
import type { TaskGroup } from '@/stores/selectors/tasks';
import { reorderedIds, rowDropPosition, type DropPosition } from './reorder';
import { TaskGroupHeader } from './TaskGroupHeader';
import { TaskRow } from './TaskRow';
import { groupNames } from './groupNames';
import type { GroupBy } from './viewConfig';

interface TaskListProps {
  groups: readonly TaskGroup[];
  groupBy: GroupBy;
  /** Upcoming: the day sections show a dashed "Nothing yet" slot when empty. */
  upcoming?: boolean;
  /** Names the view the rows belong to; another one starts drawing from the first screen again. */
  resetKey?: string;
  today: Dayjs;
  /** The lists by id, to show each task's list when `showList` is set. */
  lists: ReadonlyMap<string, Item>;
  showList: boolean;
  /** The task open in the side panel. */
  openTaskId: string | null;
  /** The tasks in the multiple selection. */
  selectedIds: ReadonlySet<string>;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
  onSelectClick: (id: string, event: MouseEvent) => boolean;
  onContextMenu: (id: string, event: MouseEvent) => void;
  /** A + on a group header. */
  onAddToGroup?: (group: TaskGroup) => void;
  /** A task dropped on a group. */
  onDropOnGroup: (taskId: string, groupKey: string) => void;
  /** The ids of a group in their new order after a drop on a row. */
  onReorder: (orderedIds: string[]) => void;
  /** What the drag carries when a task is picked up: the selection if it is part of it. */
  dragIds: (taskId: string) => string[];
}

function isTaskDrag(event: DragEvent): boolean {
  return event.dataTransfer.types.includes(TASKS_DRAG_TYPE);
}

/** The rows drawn in full at once; the rest wait to be near the screen. */
const EAGER_ROWS = 16;
/** The rows React draws before the first paint, and how many more each following turn adds: a long list (Today, Upcoming, All tasks) paints its first screen at once and fills in the rest in short turns, so no turn is a long task even on a slow machine. */
/** Rows are at least 44 px, and the list never starts above the top of the screen: one screen's height of them puts every row still to come (and its spacer, whose height is only an estimate) below the fold, so the first paint is the final one. More would only make the first turn, the one between the click and the view, longer. */
const firstRows = (): number => Math.ceil((typeof window === 'undefined' ? 900 : window.innerHeight) / 44);
// Eight: a turn right after the first paint stays short (about 25 ms at a 4x slower CPU), so the next frame and a click are not held up.
const ROWS_PER_TURN = 8;
/** What a row not drawn yet is assumed to be tall (px). */
const ROW_ROOM = 64;

/** How many rows to draw now: `firstRows()`, then more each turn until all `total` are drawn. A new `resetKey` (another view) starts again at the first screen. */
function useRowBudget(total: number, resetKey: string): number {
  const [state, setState] = useState(() => ({ key: resetKey, budget: firstRows() }));
  const budget = state.key === resetKey ? state.budget : firstRows();
  useEffect(() => {
    if (budget >= total) return;
    // After the paint of this turn, not before it.
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => setState({ key: resetKey, budget: budget + ROWS_PER_TURN }), 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [budget, total, resetKey]);
  return budget;
}

export function TaskList({ groups, groupBy, upcoming = false, resetKey = '', today, lists, showList, openTaskId, selectedIds, onOpen, onToggle, onSelectClick, onContextMenu, onAddToGroup, onDropOnGroup, onReorder, dragIds }: TaskListProps) {
  // How many rows come before each group: only the rows far down the page skip layout until they are near the screen.
  const rowsBefore = useMemo(() => {
    const before = new Map<string, number>();
    let seen = 0;
    for (const group of groups) {
      before.set(group.key, seen);
      seen += group.tasks.length;
    }
    return before;
  }, [groups]);
  const totalRows = useMemo(() => groups.reduce((sum, group) => sum + group.tasks.length, 0), [groups]);
  const budget = useRowBudget(totalRows, resetKey);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [overGroup, setOverGroup] = useState<string | null>(null);
  const [overRow, setOverRow] = useState<{ id: string; position: DropPosition } | null>(null);

  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const onRowDragOver = useCallback((id: string, event: DragEvent) => {
    if (!isTaskDrag(event)) return;
    event.preventDefault();
    setOverRow({ id, position: rowDropPosition(event) });
  }, []);

  const endDrag = () => {
    setOverGroup(null);
    setOverRow(null);
    useTaskDragStore.getState().end();
  };

  return (
    <div data-task-keys="" className="flex flex-col">
      {groups.map((group, groupIndex) => {
        const grouped = groupBy !== 'none';
        const open = !collapsed.has(group.key);
        const headingId = `task-group-${group.key}`;
        return (
          <section
            key={group.key}
            aria-labelledby={grouped ? headingId : undefined}
            data-day-section={dayOfGroupKey(group.key) ?? undefined}
            data-drop-region="true"
            onDragOver={(event) => {
              if (!isTaskDrag(event)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'move';
              setOverGroup(group.key);
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOverGroup((current) => (current === group.key ? null : current));
            }}
            onDrop={(event) => {
              if (!isTaskDrag(event)) return;
              event.preventDefault();
              const ids = useTaskDragStore.getState().ids;
              const row = overRow;
              endDrag();
              answerDrop(event, ids.length);
              // A drop on a row of this group reorders; a drop elsewhere on the group moves the tasks into it.
              const dragged = ids[0];
              if (row && dragged && group.tasks.some((t) => t.id === row.id) && group.tasks.some((t) => t.id === dragged)) {
                onReorder(reorderedIds(group.tasks.map((t) => t.id), dragged, row.id, row.position));
                return;
              }
              for (const id of ids) onDropOnGroup(id, group.key);
            }}
            className={`rounded-[var(--radius-list)] ${overGroup === group.key ? 'bg-[var(--coral-soft)] shadow-[0_0_0_7px_var(--coral-soft)]' : ''}`}
          >
            {grouped ? (
              <TaskGroupHeader group={group} groupBy={groupBy} upcoming={upcoming} today={today} open={open} first={groupIndex === 0} headingId={headingId} onToggle={() => toggle(group.key)} onAdd={onAddToGroup ? () => onAddToGroup(group) : undefined} />
            ) : null}

            {open ? (
              group.tasks.length > 0 ? (
                <ul aria-label={group.label} className="overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
                  {group.tasks.map((task, index) => (
                    (rowsBefore.get(group.key) ?? 0) + index >= budget ? null :
                    <TaskRow
                        lazy={(rowsBefore.get(group.key) ?? 0) + index >= EAGER_ROWS}
                        key={task.id}
                        task={task}
                        list={showList && !groupNames(groupBy, group.key).list ? lists.get(task.list) : undefined}
                        sameDay={groupNames(groupBy, group.key).day}
                        open={openTaskId === task.id}
                        selected={selectedIds.has(task.id)}
                        separator={index < group.tasks.length - 1}
                        dataDue={task.dueDate}
                        onOpen={onOpen}
                        onToggle={onToggle}
                        onSelectClick={onSelectClick}
                        onContextMenu={onContextMenu}
                        dragIds={dragIds}
                        onRowDragOver={onRowDragOver}
                        dropMark={overRow?.id === task.id ? overRow.position : undefined}
                      />
                  ))}
                  {/* The rows still to be drawn keep their room, so the page is as long as it will be and a day further down can be scrolled to. */}
                  {(rowsBefore.get(group.key) ?? 0) + group.tasks.length > budget ? (
                    <li aria-hidden="true" style={{ height: Math.min(group.tasks.length, (rowsBefore.get(group.key) ?? 0) + group.tasks.length - budget) * ROW_ROOM }} />
                  ) : null}
                </ul>
              ) : dayOfGroupKey(group.key) !== null ? (
                // An empty day is a 40 px dashed slot that turns coral under a dragged task.
                <p
                  data-testid="empty-day"
                  className={`flex h-10 items-center rounded-xl border-[1.5px] border-dashed px-3 text-[12.5px] ${overGroup === group.key ? 'border-[var(--coral)] bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'border-[var(--line-2)] text-[var(--ink-2)]'}`}
                >
                  {overGroup === group.key ? 'Drop to move here' : 'Nothing yet'}
                </p>
              ) : (
                <p className="rounded-[var(--radius-list)] border border-dashed border-[var(--line-2)] px-4 py-3 text-sm text-[var(--ink-2)]">{overGroup === group.key ? 'Drop here' : 'No tasks'}</p>
              )
            ) : null}
          </section>
        );
      })}
    </div>
  );
}
