/**
 * @file AnytimeColumn.tsx
 * @description The main column of the agenda (it leads, on the left): "To do" (open tasks due today with no time of day, each draggable onto the schedule), with the "from earlier" row (`lead`) on top. A desktop row is one 44 px line: the ring, the title, and the details on the right without the day (it is today) or the priority (the ring says it). How to schedule is said on the schedule while a task is dragged, not here. On a phone it shows five rows and a 44 px "Show N more" row that opens the rest in place for the day (anytimeFold), so the hours follow within about a screen. Ticking a task fills its ring, strikes the title and the row folds away.
 *
 * Dropping a task here (or anywhere off the timeline) keeps its day and drops its time; the agenda handles that drop, this column only shows that it is a place to drop.
 * Used by: the Agenda view.
 */
import { useState, type ReactNode } from 'react';
import { ChevronDown } from '@/items/icons/lucide';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import type { Item } from '@/items/types';
import { taskDragProps } from '@/items/dnd/useTaskDnd';
import type { Task } from '../types';
import { TaskMeta } from '../TaskMeta';
import { TaskCheckbox } from '../ui/TaskCheckbox';
import { announceCompletion, dropAnnouncement } from '@/stores/tasksStore';
import { useTaskKeyFocusStore } from '@/stores/taskKeyFocusStore';
import { setGrabOffset } from './grabOffset';
import { useCompletionFlow, useFoldingRow } from './useCompletionFlow';
import { useKeyRow } from '../keyRows';
import { anytimeOpenOn, foldedRows, openAnytimeOn } from './anytimeFold';

interface AnytimeColumnProps {
  tasks: readonly Task[];
  lists: ReadonlyMap<string, Item>;
  openTaskId: string | null;
  /** Highlights the column while a task is dragged somewhere off the timeline. */
  dropping: boolean;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
  /** A phone: five rows, then "Show N more" (anytimeFold). */
  fold?: boolean;
  /** Today, for how long "Show N more" stays open. */
  todayISO: string;
  /** Above the rows: the "from earlier" row. */
  lead?: ReactNode;
}


/** One open task of Today, draggable onto the schedule; `showDate` keeps its (old) date, for the "from earlier" rows. */
export function AnytimeRow({ task, list, open, oneLine, showDate = false, onOpen, onToggle }: { task: Task; list: Item | undefined; open: boolean; oneLine: boolean; showDate?: boolean; onOpen: (id: string) => void; onToggle: (id: string) => void }) {
  const flow = useCompletionFlow(() => onToggle(task.id));
  const row = useFoldingRow<HTMLLIElement>(flow.phase);
  const playing = flow.phase !== 'idle';
  const struck = flow.phase === 'holding' || flow.phase === 'folding';
  const drag = taskDragProps(() => [task.id]);
  const keyFocused = useTaskKeyFocusStore((s) => s.focusedId === task.id);
  const onCheck = () => {
    if (playing) {
      flow.cancel();
      dropAnnouncement(task.id);
    } else {
      announceCompletion(task, flow.cancel);
      flow.start();
    }
  };
  // X on the row the keyboard is on ticks it as the circle does.
  useKeyRow(task.id, onCheck);
  return (
    <li
      ref={row}
      data-testid="anytime-row"
      data-task-id={task.id}
      data-key-focus={keyFocused ? 'true' : undefined}
      aria-current={open ? 'true' : undefined}
      {...drag}
      onDragStart={(event) => {
        setGrabOffset(0);
        drag.onDragStart(event);
      }}
      className={`group/arow flex gap-2.5 border-b border-[var(--line)] last:border-b-0 ${oneLine ? 'min-h-11 items-center px-3 py-2' : 'items-start p-3'} ${playing ? 'task-row-fold' : ''} ${open ? 'bg-[var(--coral-soft)]' : 'hover:bg-[var(--hover)]'} ${keyFocused ? 'ring-2 ring-inset ring-[var(--coral-line)]' : ''}`}
    >
      <TaskCheckbox
        completed={false}
        completing={playing}
        priority={task.priority}
        onChange={onCheck}
        label={`Complete “${task.title}”`}
        className={oneLine ? '' : 'mt-px'}
      />
      <button type="button" data-task-open="" onClick={() => onOpen(task.id)} className={`min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] group-data-[key-focus=true]/arow:focus-visible:ring-0 ${oneLine ? 'flex items-center gap-3' : ''}`}>
        <span className={`${oneLine ? 'min-w-0 flex-1 truncate' : 'block [overflow-wrap:anywhere]'} text-sm font-medium leading-5 ${struck ? 'text-[var(--ink-3)] line-through' : 'text-[var(--ink)]'}`}>{task.title}</span>
        <TaskMeta task={task} list={list} sameDay={!showDate} nowrap={oneLine} className={oneLine ? 'flex-none justify-end' : 'mt-0.5'} />
      </button>
    </li>
  );
}

export function AnytimeColumn({ tasks, lists, openTaskId, dropping, onOpen, onToggle, fold = false, todayISO, lead }: AnytimeColumnProps) {
  const [open, setOpen] = useState(() => anytimeOpenOn(todayISO));
  const { shown, hidden } = foldedRows(tasks, fold && !open);
  return (
    <section aria-label="To do" data-task-keys="" className="flex w-full min-w-0 flex-col gap-2">
      <h2 className="m-0 flex items-baseline gap-2 text-[13px] font-semibold text-[var(--ink-2)]">
        To do <span className="font-medium tabular-nums text-[var(--ink-2)]">{tasks.length}</span>
      </h2>
      {lead}
      <div className={`overflow-hidden rounded-2xl border ${dropping ? 'border-[var(--coral)] bg-[var(--coral-soft)]' : 'border-[var(--line)]'}`} data-testid="anytime-drop">
        {tasks.length > 0 ? (
          <ul aria-label="To do">
            {shown.map((task) => (
              <AnytimeRow key={task.id} task={task} list={lists.get(task.list)} open={openTaskId === task.id} oneLine={!fold} onOpen={onOpen} onToggle={onToggle} />
            ))}
            {hidden > 0 ? (
              // The rest of the day's list opens in place, and stays open for today.
              <li>
                <button
                  type="button"
                  aria-expanded={false}
                  onClick={() => {
                    openAnytimeOn(todayISO);
                    setOpen(true);
                  }}
                  className="flex h-11 w-full items-center justify-center gap-1.5 text-[13.5px] font-medium text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
                >
                  Show {hidden} more
                  <ChevronDown className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
                </button>
              </li>
            ) : null}
          </ul>
        ) : (
          <EmptyState kind="tasks" size="compact" title={dropping ? 'Drop to remove the time' : 'Nothing without a time'}>
            Anytime, Today · drop tasks here
          </EmptyState>
        )}
      </div>
    </section>
  );
}
