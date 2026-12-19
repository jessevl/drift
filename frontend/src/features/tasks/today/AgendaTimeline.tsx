/**
 * @file AgendaTimeline.tsx
 * @description The hour gutter and the timed tasks of Today: hour lines every 64 px (mono labels) over the day's own hours with empty hours folded, and the whole working day while a task from the list is dragged, a coral "now" line, one block per timed task, and the drop target for giving a task a time. While a task is dragged over it a dashed slot shows where it lands, snapped to 15 minutes; dropping sets the day (today) and the time. The bottom edge of a block drags (or takes the arrow keys) to change its length.
 *
 * Drag and drop is the browser's own, carrying the same task payload as the list rows, so a task from anywhere on the page can land here. On a touch screen a long press lifts a block and the finger carries it (`useAgendaTouchLift`), and the length handle is always drawn and large enough for a finger; the Time row of the task's properties sets the same fields.
 * Used by: the Agenda view.
 */
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';
import { hapticLongPress } from '@frameer/lib/haptics';
import { baseName } from '@/items/registry';
import type { Item } from '@/items/types';
import { answerDrop } from '@/items/dnd/dragLayer';
import { taskDragProps } from '@/items/dnd/useTaskDnd';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList } from '@/items/ui/MenuList';
import { TASKS_DRAG_TYPE, useTaskDragStore } from '@/stores/taskDragStore';
import { useTasksStore } from '@/stores/tasksStore';
import { normalizePatch } from '../taskPatch';
import { DEFAULT_DURATION, formatMinutes, SNAP_MINUTES } from '@/lib/taskTime';
import { TaskCheckbox } from '../ui/TaskCheckbox';
import {
  agendaRange,
  compactRange,
  FOLD_PX,
  hourLines,
  COMPACT_BLOCK_PX,
  RAIL_LANES,
  minutesToPx,
  overflowsOf,
  placeBlocks,
  rangeHeight,
  resizedDuration,
  slotStart,
  spanText,
  type AgendaRange,
  type Overflow,
  type PlacedBlock,
  type TimedTask,
} from './agendaLayout';
import { grabOffset, setGrabOffset } from './grabOffset';
import { useAgendaTouchLift, LIFT_AFTER_MS, LIFT_DRIFT_PX } from './useAgendaTouchLift';
import { useCompletionFlow } from './useCompletionFlow';
import { useNow } from './useNow';

interface AgendaTimelineProps {
  timed: readonly TimedTask[];
  todayISO: string;
  lists: ReadonlyMap<string, Item>;
  openTaskId: string | null;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
}

const GUTTER = 56;
const isTaskDrag = (event: DragEvent): boolean => event.dataTransfer.types.includes(TASKS_DRAG_TYPE);
/** Sets a task's day, time and (optionally) length through the same rules the property rows use. */
function scheduleTask(id: string, todayISO: string, start: number | undefined, durationMinutes?: number): void {
  const { tasksById, patchTasks } = useTasksStore.getState();
  const task = tasksById[id];
  if (!task) return;
  const patch = { dueDate: todayISO, dueTime: start, ...(durationMinutes === undefined ? {} : { durationMinutes }) };
  // A drag and a resize are reschedules: one toast with Undo, and Cmd+Z, like every other change of a time.
  const message = durationMinutes !== undefined ? `Changed “${task.title}” to ${durationMinutes} minutes` : start === undefined ? `Took the time off “${task.title}”` : `Moved “${task.title}” to ${formatMinutes(start)}`;
  patchTasks([id], normalizePatch(task, patch), message);
}

interface BlockProps {
  block: PlacedBlock;
  list: Item | undefined;
  open: boolean;
  dragging: boolean;
  range: AgendaRange;
  liveDuration: number | undefined;
  /** A touch long press lifted this block (see useAgendaTouchLift). */
  lifted: boolean;
  onLift: (id: string, clientY: number, offsetPx: number) => void;
  onResizing: (id: string, duration: number | null) => void;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
}

function TimedBlock({ block, list, open, dragging, range, liveDuration, lifted, onLift, onResizing, onOpen, onToggle }: BlockProps) {
  const { task } = block;
  const flow = useCompletionFlow(() => onToggle(task.id));
  const playing = flow.phase !== 'idle';
  const struck = task.completed || flow.phase === 'holding' || flow.phase === 'folding';
  const duration = liveDuration ?? block.duration;
  const height = Math.max(block.height, liveDuration === undefined ? 0 : (liveDuration * 64) / 60);
  // A block under 48 px is one line: the title with its times beside it; side by side with another block the title gets the width and the times go to the tooltip.
  const compact = height < COMPACT_BLOCK_PX;
  const done = (task.subtasks ?? []).filter((s) => s.completed).length;
  const total = (task.subtasks ?? []).length;

  // Where the bottom edge was picked up: the pointer's y and the length then.
  const origin = useRef<{ y: number; duration: number } | null>(null);
  const commit = (minutes: number) => {
    if (minutes !== (task.durationMinutes ?? DEFAULT_DURATION)) scheduleTask(task.id, task.dueDate ?? '', task.dueTime, minutes);
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (liveDuration === undefined || !origin.current) return;
    onResizing(task.id, resizedDuration(block.start, origin.current.duration, event.clientY - origin.current.y, range));
  };
  const onPointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    if (liveDuration === undefined) return;
    origin.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    onResizing(task.id, null);
    commit(liveDuration);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.key === 'ArrowDown' ? SNAP_MINUTES : event.key === 'ArrowUp' ? -SNAP_MINUTES : 0;
    if (step === 0) return;
    event.preventDefault();
    commit(Math.max(SNAP_MINUTES, duration + step));
  };

  // A finger resting on the block lifts it. Moving first means a scroll, so the wait is dropped.
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  // The click that follows the lift must not open the task.
  const liftedNow = useRef(false);
  const stopWaiting = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => stopWaiting, []);
  const onBlockPointerDown = (event: PointerEvent<HTMLLIElement>) => {
    liftedNow.current = false;
    if (event.pointerType !== 'touch' || liveDuration !== undefined || (event.target instanceof Element && event.target.closest('[data-testid="agenda-resize"], [role="checkbox"], input'))) return;
    stopWaiting();
    const { clientX: x, clientY: y } = event;
    const top = event.currentTarget.getBoundingClientRect().top;
    press.current = {
      x,
      y,
      timer: window.setTimeout(() => {
        press.current = null;
        liftedNow.current = true;
        hapticLongPress();
        onLift(task.id, y, y - top);
      }, LIFT_AFTER_MS),
    };
  };
  const onBlockPointerMove = (event: PointerEvent<HTMLLIElement>) => {
    const waiting = press.current;
    if (waiting && Math.hypot(event.clientX - waiting.x, event.clientY - waiting.y) > LIFT_DRIFT_PX) stopWaiting();
  };

  const drag = taskDragProps(() => [task.id]);
  const lane = `calc((100% - ${GUTTER + 8}px) / ${block.columns})`;
  // Side by side with another block: the lane is narrow, so the title may take two or three short lines (not one truncated one) and the padding is tighter.
  const narrow = block.columns > 1;

  return (
    <li
      data-testid="agenda-block"
      title={`${task.title} · ${spanText(block.start, duration, formatMinutes)}`}
      data-task-id={task.id}
      data-start={block.start}
      data-duration={duration}
      data-crosses={block.crosses}
      aria-current={open ? 'true' : undefined}
      draggable={liveDuration === undefined}
      onPointerDown={onBlockPointerDown}
      onPointerMove={onBlockPointerMove}
      onPointerUp={stopWaiting}
      onPointerCancel={stopWaiting}
      onContextMenu={(event) => {
        // A long press on a phone also asks for a context menu; the lift is the long press here.
        if (press.current || liftedNow.current) event.preventDefault();
      }}
      onDragStart={(event) => {
        setGrabOffset(event.clientY - event.currentTarget.getBoundingClientRect().top);
        drag.onDragStart(event);
      }}
      onDragEnd={() => {
        setGrabOffset(0);
        drag.onDragEnd();
      }}
      style={{ top: block.top, height, left: `calc(${GUTTER}px + ${lane} * ${block.column})`, width: `calc(${lane} - 4px)` }}
      className={`group absolute flex rounded-xl ${narrow ? 'gap-1.5 px-2' : 'gap-2.5 px-3'} ${compact ? 'items-center py-0.5' : 'items-start py-2'} ${
        open ? 'bg-[var(--coral-soft)] shadow-[inset_0_0_0_1px_var(--coral-line)]' : 'bg-[var(--paper-2)] shadow-[inset_0_0_0_1px_var(--line)] hover:bg-[var(--hover)]'
      } ${task.completed && !playing ? 'opacity-55' : ''} ${dragging || lifted ? 'opacity-40' : ''} [@media(pointer:coarse)]:select-none`}
    >
      <TaskCheckbox
        completed={task.completed}
        completing={playing}
        priority={task.priority}
        onChange={() => (task.completed ? onToggle(task.id) : playing ? flow.cancel() : flow.start())}
        label={task.completed ? `Mark “${task.title}” not done` : `Complete “${task.title}”`}
        className="mt-px"
      />
      <button type="button" onClick={() => (liftedNow.current ? (liftedNow.current = false) : onOpen(task.id))} className={`min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${compact ? 'flex items-baseline gap-2' : ''}`}>
        <span className={`${narrow ? `${height >= 56 ? 'line-clamp-3' : 'line-clamp-2'} block break-words text-[13px] leading-[15px]` : compact ? 'min-w-0 flex-shrink truncate text-sm leading-5' : 'block truncate text-sm leading-5'} ${open ? 'font-semibold' : 'font-medium'} ${struck ? 'text-[var(--ink-3)] line-through' : 'text-[var(--ink)]'}`}>{task.title}</span>
        <span className={`${compact ? (block.columns > 1 ? 'hidden' : 'flex-none whitespace-nowrap') : 'block truncate'} text-xs leading-[18px] text-[var(--ink-2)]`}>
          {block.crosses === 'from' ? `Continued from yesterday · until ${formatMinutes(block.start + duration)}` : block.crosses === 'next' ? `${formatMinutes(block.start)} · continues tomorrow` : spanText(block.start, duration, formatMinutes)}
          {list && !compact ? ` · ${baseName(list)}` : ''}
          {total > 0 ? ` · ${done}/${total}` : ''}
        </span>
      </button>
      {block.crosses === 'from' ? null : (
      <button
        type="button"
        aria-label={`Change the length of “${task.title}”, now ${duration} minutes`}
        data-testid="agenda-resize"
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          origin.current = { y: event.clientY, duration };
          onResizing(task.id, duration);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => onResizing(task.id, null)}
        onKeyDown={onKeyDown}
        // On a touch screen the hit area is a 64x44 px box centred on the bottom edge, 12 px of it below the block; the bar is drawn on the edge itself. Narrow and centred, so the title and the circle of this block and the next stay tappable.
        className="absolute inset-x-3 bottom-0 flex h-3 cursor-ns-resize touch-none items-end justify-center rounded-b-xl opacity-0 outline-none group-hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] [@media(pointer:coarse)]:inset-x-auto [@media(pointer:coarse)]:-bottom-3 [@media(pointer:coarse)]:left-1/2 [@media(pointer:coarse)]:z-[1] [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-16 [@media(pointer:coarse)]:-translate-x-1/2 [@media(pointer:coarse)]:pb-3 [@media(pointer:coarse)]:opacity-100"
      >
        <span className="mb-0.5 h-[3px] w-8 rounded-full bg-[var(--line-2)]" aria-hidden="true" />
      </button>
      )}
    </li>
  );
}

export function AgendaTimeline({ timed, todayISO, lists, openTaskId, onOpen, onToggle }: AgendaTimelineProps) {
  const now = useNow();
  const gridRef = useRef<HTMLOListElement | null>(null);
  const [slot, setSlot] = useState<{ start: number; duration: number } | null>(null);
  // The start the dashed slot showed last: a drop writes exactly that.
  const slotRef = useRef<number | null>(null);
  const [resizing, setResizing] = useState<{ id: string; duration: number } | null>(null);
  const draggingIds = useTaskDragStore((s) => s.ids);

  // The hours follow the lengths while a block is being resized, so it can grow past the last line.
  const live = resizing ? timed.map((t) => (t.task.id === resizing.id ? { ...t, duration: resizing.duration } : t)) : timed;
  // The rail shows the day's own hours, with empty hours folded, and at most two blocks side by side. While a task
  // from the list is dragged it opens to the whole working day without folds, so any hour can take the drop, not only the busy
  // ones; a block of the rail being moved keeps the rail as it is, so the hours do not shift under the finger that holds it.
  const incoming = draggingIds.length > 0 && !draggingIds.some((id) => timed.some((t) => t.task.id === id));
  const range = incoming ? agendaRange(live, now) : compactRange(live, now);
  const placed = placeBlocks(live, range, RAIL_LANES);
  const blocks = placed.filter((block) => !block.hidden);
  const overflows = overflowsOf(placed);
  // The "+N" of a busy stretch lists the blocks it hides.
  const [more, setMore] = useState<{ overflow: Overflow; anchor: PanelAnchor } | null>(null);
  const { liftedId, lift } = useAgendaTouchLift({ grid: gridRef, range, showSlot: setSlot, schedule: (id, start) => scheduleTask(id, todayISO, start) });
  const nowInRange = now >= range.startHour * 60 && now <= range.endHour * 60;

  const pointerMinutes = (event: DragEvent, duration: number): number => {
    const top = gridRef.current?.getBoundingClientRect().top ?? 0;
    return slotStart(event.clientY - top, grabOffset(), range, duration);
  };
  const draggedDuration = (): number => {
    const first = useTaskDragStore.getState().ids[0];
    return (first ? useTasksStore.getState().tasksById[first]?.durationMinutes : undefined) ?? DEFAULT_DURATION;
  };

  const onDragOver = (event: DragEvent) => {
    if (!isTaskDrag(event)) return;
    event.preventDefault();
    // The agenda around the timeline treats a drop as "no time"; here it is a time.
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const duration = draggedDuration();
    const start = pointerMinutes(event, duration);
    slotRef.current = start;
    setSlot((current) => (current && current.start === start && current.duration === duration ? current : { start, duration }));
  };

  const onDrop = (event: DragEvent) => {
    if (!isTaskDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    const ids = useTaskDragStore.getState().ids;
    const { tasksById } = useTasksStore.getState();
    const first = ids[0] ? tasksById[ids[0]] : undefined;
    // Read the slot before the grab offset is reset: the offset is part of the maths (else a block grabbed by its middle lands half its height late).
    let start = slotRef.current ?? pointerMinutes(event, first?.durationMinutes ?? DEFAULT_DURATION);
    slotRef.current = null;
    setSlot(null);
    setGrabOffset(0);
    useTaskDragStore.getState().end();
    answerDrop(event, ids.length);
    // Several tasks dropped together stack one after the other.
    for (const id of ids) {
      const task = tasksById[id];
      if (!task) continue;
      scheduleTask(id, todayISO, start);
      start = Math.min(start + (task.durationMinutes ?? DEFAULT_DURATION), 24 * 60 - SNAP_MINUTES);
    }
  };

  const onResizing = (id: string, duration: number | null) => setResizing(duration === null ? null : { id, duration });

  return (
    <section aria-label="Timeline" className="relative min-w-0 flex-1" style={{ height: rangeHeight(range) + 12 }}>
      <ol
        ref={gridRef}
        data-testid="agenda-grid"
        data-drop-region="true"
        onDragEnter={(event) => {
          if (isTaskDrag(event)) event.preventDefault();
        }}
        onDragOver={onDragOver}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
            slotRef.current = null;
            setSlot(null);
          }
        }}
        onDrop={onDrop}
        className="absolute inset-x-0 top-0 m-0 list-none p-0"
        style={{ height: rangeHeight(range) }}
      >
        {hourLines(range).map((hour) => (
          <li key={hour} aria-hidden="true" className="pointer-events-none absolute inset-x-0 flex -translate-y-1/2 items-center gap-1.5" style={{ top: minutesToPx(hour * 60, range) }}>
            <span className="w-11 font-mono text-[11.5px] text-[var(--ink-2)]">{formatMinutes(hour * 60)}</span>
            <span className="h-px flex-1 bg-[var(--line)]" />
          </li>
        ))}
        {(range.folds ?? []).map((fold) => (
          <li
            key={`fold-${fold.from}`}
            aria-hidden="true"
            data-testid="agenda-fold"
            className="pointer-events-none absolute flex items-center justify-center rounded-xl border border-dashed border-[var(--line-2)] text-[12px] text-[var(--ink-2)]"
            style={{ left: GUTTER, right: 8, top: minutesToPx(fold.from, range) + 2, height: FOLD_PX - 4 }}
          >
            {formatMinutes(fold.from)} to {formatMinutes(fold.to)} free
          </li>
        ))}
        {nowInRange ? (
          <li aria-hidden="true" data-testid="agenda-now" className="pointer-events-none absolute right-0 h-0.5 bg-[var(--coral)]" style={{ left: GUTTER - 6, top: minutesToPx(now, range) }}>
            <span className="absolute -left-[5px] -top-1 h-2.5 w-2.5 rounded-full bg-[var(--coral)]" />
          </li>
        ) : null}
        {blocks.map((block) => (
          <TimedBlock
            key={block.task.id}
            block={block}
            list={lists.get(block.task.list)}
            open={openTaskId === block.task.id}
            dragging={draggingIds.includes(block.task.id)}
            range={range}
            liveDuration={resizing?.id === block.task.id ? resizing.duration : undefined}
            lifted={liftedId === block.task.id}
            onLift={lift}
            onResizing={onResizing}
            onOpen={onOpen}
            onToggle={onToggle}
          />
        ))}
        {overflows.map((overflow) => (
          <li key={`more-${overflow.cluster}`} className="absolute" style={{ top: overflow.top, height: 48, left: `calc(${GUTTER}px + (100% - ${GUTTER + 8}px) / ${overflow.columns} * ${overflow.column})`, width: `calc((100% - ${GUTTER + 8}px) / ${overflow.columns} - 4px)` }}>
            <button
              type="button"
              data-testid="agenda-more"
              aria-haspopup="menu"
              aria-label={`${overflow.blocks.length} more at ${formatMinutes(overflow.blocks[0]?.start ?? 0)}`}
              onClick={(event) => setMore({ overflow, anchor: anchorOf(event.currentTarget) })}
              className="flex h-full w-full items-center justify-center rounded-xl bg-[var(--paper-3)] text-sm font-semibold text-[var(--ink-2)] shadow-[inset_0_0_0_1px_var(--line)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              +{overflow.blocks.length}
            </button>
          </li>
        ))}
        {slot ? (
          <li
            aria-hidden="true"
            data-testid="agenda-slot"
            data-start={slot.start}
            className="pointer-events-none absolute flex items-center rounded-xl border-2 border-dashed border-[var(--coral)] bg-[var(--coral-soft)] px-3 text-[12.5px] font-semibold text-[var(--coral-ink)]"
            style={{ left: GUTTER, right: 8, top: minutesToPx(slot.start, range), height: Math.max((slot.duration * 64) / 60, 40) }}
          >
            {spanText(slot.start, slot.duration, formatMinutes)} · drop to schedule
          </li>
        ) : null}
      </ol>
      {more ? (
        <FloatingPanel anchor={more.anchor} onClose={() => setMore(null)} label="More tasks at this time" role="menu">
          <MenuList
            onDone={() => setMore(null)}
            entries={more.overflow.blocks.map((block) => ({ id: block.task.id, label: block.task.title, hint: formatMinutes(block.start), onSelect: () => onOpen(block.task.id) }))}
          />
        </FloatingPanel>
      ) : null}
    </section>
  );
}
