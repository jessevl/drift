/**
 * @file CompletedToday.tsx
 * @description The collapsed "Completed today · N" group under the Today list, where a ticked-off task lands after its row folds away: a 36 px bar with green dots stacked with a small overlap, opening to the tasks (ticking one again brings it back to the list).
 *
 * Used by: the tasks landing (Today).
 */
import { useId, useState } from 'react';
import { Check, ChevronRight } from '@/items/icons/lucide';
import type { Item } from '@/items/types';
import { openTaskInPanel } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import { TaskRow } from '../TaskRow';
import type { Task } from '../types';

const MAX_DOTS = 5;

export function CompletedToday({ tasks, lists }: { tasks: readonly Task[]; lists: ReadonlyMap<string, Item> }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (tasks.length === 0) return null;

  return (
    <section aria-label="Completed today">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((current) => !current)}
        className="flex h-9 w-full items-center gap-2.5 rounded-[var(--radius-tree)] bg-[var(--paper-2)] px-3 text-left text-[13px] font-semibold text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
      >
        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-90' : ''}`} strokeWidth={1.8} aria-hidden="true" />
        <span>Completed today · {tasks.length}</span>
        <span className="ml-auto flex items-center pr-1" aria-hidden="true">
          {tasks.slice(0, MAX_DOTS).map((task, index) => (
            <span key={task.id} className={`flex h-4 w-4 items-center justify-center rounded-full border-2 border-[var(--paper-2)] bg-[var(--state-saved)] text-white ${index > 0 ? '-ml-1' : ''}`}>
              <Check className="h-2 w-2" strokeWidth={4} />
            </span>
          ))}
        </span>
      </button>
      {open ? (
        <ul id={panel} aria-label="Completed today" className="mt-2 overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
          {tasks.map((task, index) => (
            <TaskRow key={task.id} task={task} list={lists.get(task.list)} separator={index < tasks.length - 1} onOpen={openTaskInPanel} onToggle={(id) => useTasksStore.getState().toggleComplete(id)} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
