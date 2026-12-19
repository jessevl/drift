/**
 * @file AgendaView.tsx
 * @description Today as an agenda: the date header, the quick-add field, then the to-do list (the "from earlier" row on top, then the tasks with no time) and beside it the schedule rail, the hour timeline of the day's own hours with empty hours folded, which sticks while the list scrolls (three fifths and two fifths of the width; under 900 px they stack, the list first). On a phone the schedule is a short list (PhoneSchedule) above the to-do list, and the "from earlier" row follows the list. A task dropped on the timeline gets a time; a task dropped anywhere else in the agenda keeps its day and loses its time; while one is dragged the rail's heading says where to drop it.
 *
 * The caller passes the tasks of Today (overdue, today's and what was finished today, with the view's filters applied) and the slot for the quick-add field and the "Completed today" group.
 * Used by: the tasks landing (Today).
 */
import { useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import type { Item } from '@/items/types';
import { TASKS_DRAG_TYPE, useTaskDragStore } from '@/stores/taskDragStore';
import { openTaskInPanel, useTaskUiStore } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import { BulkTaskPicker } from '../BulkTaskPicker';
import { normalizePatch } from '../taskPatch';
import type { Task } from '../types';
import { useTaskKeys } from '../useTaskKeys';
import { AgendaTimeline } from './AgendaTimeline';
import { AnytimeColumn } from './AnytimeColumn';
import { splitDay } from './agendaLayout';
import { OverdueBanner } from './OverdueBanner';
import { PhoneSchedule } from './PhoneSchedule';
import { useRowsReady } from '@/lib/useRowsReady';
import { useIsMobile } from '@frameer/shell/useShellMode';

interface AgendaViewProps {
  /** Today's tasks as the view shows them: filters applied, completed ones included. */
  tasks: readonly Task[];
  lists: ReadonlyMap<string, Item>;
  todayISO: string;
  /** The title block of Today (the date, what is left, the ring), drawn by the landing. */
  header: ReactNode;
  /** The quick-add field. */
  quickAdd: ReactNode;
  /** Under the columns: the "Completed today" group. */
  footer?: ReactNode;
}

const isTaskDrag = (event: DragEvent): boolean => event.dataTransfer.types.includes(TASKS_DRAG_TYPE);

export function AgendaView({ tasks, lists, todayISO, header, quickAdd, footer }: AgendaViewProps) {
  useTaskKeys();
  const timelineArea = useRef<HTMLDivElement>(null);
  const [offTimeline, setOffTimeline] = useState(false);
  const openTaskId = useTaskUiStore((s) => s.selectedTaskId);
  const loading = useTasksStore((s) => s.isLoading);
  const phone = useIsMobile();
  // The day's parts and the desk wait one background render, when Today opens and when the tasks arrive: the title and quick add paint at once, and the day follows in a render React splits into slices.
  const ready = useRowsReady(loading ? 'agenda-loading' : 'agenda');
  const split = useMemo(() => splitDay(tasks, todayISO), [tasks, todayISO]);
  const onToggle = (id: string) => useTasksStore.getState().toggleComplete(id);

  // Anything dropped off the timeline keeps its day and loses its time.
  const onDragOverCapture = (event: DragEvent) => {
    if (!isTaskDrag(event)) return;
    const inside = event.target instanceof Node && (timelineArea.current?.contains(event.target) ?? false);
    setOffTimeline(!inside);
    if (!inside) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    }
  };
  const onDrop = (event: DragEvent) => {
    if (!isTaskDrag(event)) return;
    event.preventDefault();
    const ids = useTaskDragStore.getState().ids;
    useTaskDragStore.getState().end();
    setOffTimeline(false);
    const { tasksById, updateTask } = useTasksStore.getState();
    for (const id of ids) {
      const task = tasksById[id];
      if (task) updateTask(id, normalizePatch(task, { dueDate: todayISO, dueTime: undefined }));
    }
  };

  const dragging = useTaskDragStore((s) => s.ids.length > 0);
  const overdue = <OverdueBanner tasks={split.overdue} todayISO={todayISO} lists={lists} onOpen={openTaskInPanel} onToggle={onToggle} />;
  const todo = <AnytimeColumn tasks={split.anytime} lists={lists} openTaskId={openTaskId} dropping={offTimeline} onOpen={openTaskInPanel} onToggle={onToggle} fold={phone} todayISO={todayISO} lead={phone ? undefined : overdue} />;

  return (
    <div
      className="flex min-w-0 flex-1 flex-col gap-3 md:gap-4"
      onDragEnter={(event) => {
        if (isTaskDrag(event)) event.preventDefault();
      }}
      onDragOverCapture={onDragOverCapture}
      onDragLeave={(event) => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setOffTimeline(false);
      }}
      onDrop={onDrop}
    >
      {header}
      {quickAdd}
      {loading || !ready ? (
        // Until the tasks are in (and in the render that opens Today), the day's parts are not drawn; the space is held instead.
        <div data-testid="agenda-loading" aria-busy="true" className="min-h-[60vh]" />
      ) : phone ? (
        // The phone: the schedule as a short list (no hour grid at 390 px), the list, then "from earlier" after it, so the day's first task stays in the top third, then what is done.
        <>
          <PhoneSchedule timed={split.timed} lists={lists} onOpen={openTaskInPanel} onToggle={onToggle} />
          {todo}
          {overdue}
          {footer}
        </>
      ) : (
        // The list leads (most of a day has no time); the schedule is a rail beside it that stays in view while the list scrolls.
        <div className="flex flex-col gap-6 md:pt-1 min-[900px]:grid min-[900px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] min-[900px]:items-start min-[900px]:gap-6">
          <div className="flex min-w-0 flex-col gap-3">
            {todo}
            {footer}
          </div>
          <section aria-label="Schedule" className="flex min-w-0 flex-col gap-2 min-[900px]:sticky min-[900px]:top-[calc(var(--stage-top)+12px)]">
            <h2 className="m-0 flex items-baseline gap-2 text-[13px] font-semibold text-[var(--ink-2)]">
              Schedule <span className="font-medium tabular-nums text-[var(--ink-2)]">{split.timed.length}</span>
              {dragging ? <span className="ml-auto font-medium text-[var(--coral-ink)]">Drop on an hour to give it a time</span> : null}
            </h2>
            {/* A rail taller than the screen scrolls inside its box, so a sticky rail never hides its last hours behind the end of the page. */}
            <div ref={timelineArea} className="flex min-w-0 rounded-2xl border border-[var(--line)] bg-[var(--paper-2)] py-4 pl-3 pr-1 min-[900px]:max-h-[calc(100dvh-var(--stage-top)-88px)] min-[900px]:overflow-y-auto min-[900px]:overscroll-contain">
              <AgendaTimeline timed={split.timed} todayISO={todayISO} lists={lists} openTaskId={openTaskId} onOpen={openTaskInPanel} onToggle={onToggle} />
            </div>
          </section>
        </div>
      )}
      <BulkTaskPicker />
    </div>
  );
}
