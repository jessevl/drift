/**
 * @file OverdueBanner.tsx
 * @description The "from earlier" row at the top of Today's to-do list (after it on a phone): open tasks due before today, folded to one 44 px row ("14 from earlier · Draft the newsletter and 13 more" and "Move all to today" as a quiet link). The chevron opens the tasks themselves as rows (each with its old date) to deal with one by one, and "Move all to another day" (a calendar that moves them all to the day picked). It replaces the full-width coral banner above the day: late work is visible, but no longer louder than the day.
 *
 * Every button is at least 44 px tall on a touch screen. Nothing is drawn when nothing is overdue.
 * Used by: the Agenda view.
 */
import { useState } from 'react';
import dayjs from 'dayjs';
import type { Item } from '@/items/types';
import { ChevronDown } from '@/items/icons/lucide';
import { useTasksStore } from '@/stores/tasksStore';
import type { Task } from '../types';
import { CalendarPicker } from '../ui/CalendarPicker';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { AnytimeRow } from './AnytimeColumn';

interface OverdueBannerProps {
  tasks: readonly Task[];
  todayISO: string;
  lists: ReadonlyMap<string, Item>;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
}

const LINK = 'flex h-11 flex-none items-center px-2 text-[13px] font-semibold text-[var(--coral-ink)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]';

export function OverdueBanner({ tasks, todayISO, lists, onOpen, onToggle }: OverdueBannerProps) {
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState(false);
  const phone = useIsMobile();
  const openTaskId = useTaskUiStore((s) => s.selectedTaskId);
  const first = tasks[0];
  if (!first) return null;
  const ids = tasks.map((t) => t.id);
  const moveAll = (dueDate: string) => {
    useTasksStore.getState().patchTasks(ids, { dueDate }, `Moved ${ids.length === 1 ? '1 task' : `${ids.length} tasks`} to ${dayjs(dueDate).isSame(dayjs(), 'day') ? 'today' : dayjs(dueDate).format('D MMM')}`);
    setPicking(false);
  };

  return (
    <section aria-label="From earlier" className="overflow-hidden rounded-2xl bg-[var(--coral-soft)] text-[13.5px]">
      <div className="flex h-11 items-center gap-2 pl-3.5">
        <span className="flex-none font-semibold text-[var(--coral-ink)]">{tasks.length} from earlier</span>
        <span data-testid="overdue-was" className="min-w-0 flex-1 truncate text-[var(--ink-2)] max-md:hidden">
          {first.title}
          {tasks.length > 1 ? ` and ${tasks.length - 1} more` : ''}
        </span>
        <span className="flex-1 md:hidden" />
        <button type="button" onClick={() => moveAll(todayISO)} className={LINK}>
          Move all to today
        </button>
        <button
          type="button"
          aria-expanded={open}
          aria-label={open ? 'Hide the tasks from earlier' : 'Show the tasks from earlier'}
          onClick={() => setOpen((on) => !on)}
          className="flex h-11 w-11 flex-none items-center justify-center text-[var(--coral-ink)] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]"
        >
          <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
      {open ? (
        <div className="flex flex-col gap-2 px-1.5 pb-1.5">
          <ul aria-label="Tasks from earlier" className="m-0 list-none overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--paper)] p-0">
            {tasks.map((task) => (
              <AnytimeRow key={task.id} task={task} list={lists.get(task.list)} open={openTaskId === task.id} oneLine={!phone} showDate onOpen={onOpen} onToggle={onToggle} />
            ))}
          </ul>
          <div className="flex justify-end">
            <button type="button" aria-expanded={picking} onClick={() => setPicking((on) => !on)} className={LINK}>
              Move all to another day
            </button>
          </div>
          {picking ? (
            <div className="self-end rounded-[var(--radius-thumb)] border border-[var(--line)] bg-[var(--paper)] p-2 shadow-[var(--shadow-float)]">
              <CalendarPicker value={first.dueDate} onChange={moveAll} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
