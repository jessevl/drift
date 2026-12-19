/**
 * @file Logbook.tsx
 * @description The Logbook at `/tasks/logbook`: the tasks that were completed, by the day they were done (Today, Yesterday, Mon 7 Dec), each with its list, the time, and who completed it when the workspace has other people. A tick takes a task back to open ("Marked not done", with Undo). Fourteen days at a time; "Show earlier" adds fourteen more.
 * Used by: the Logbook route, the week line of Upcoming.
 */
import { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { EmptyState } from '@frameer/components/ui/EmptyState';
import { fetchWorkspaceActivity } from '@/api/homeApi';
import { baseName } from '@/items/registry';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import { getTodayISO } from '@/lib/dateUtils';
import { useAuthStore } from '@/stores/authStore';
import { openTaskInPanel } from '@/stores/taskUiStore';
import { useTaskList, useTasksStore } from '@/stores/tasksStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { logbookDayLabel, logbookDays } from './logbook';
import { TaskCheckbox } from './ui/TaskCheckbox';
import { useLiveListIds, useTaskLists } from './useTaskLists';
import { inLiveLists } from '@/stores/selectors/tasks';

const STEP_DAYS = 14;

/** Who completed which task, from the workspace's recent activity (task id to user id and name). Empty until it arrives, and when it cannot be read. */
function useCompletedBy(): ReadonlyMap<string, { id: string; name: string }> {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const [by, setBy] = useState<ReadonlyMap<string, { id: string; name: string }>>(new Map());
  useEffect(() => {
    if (!workspace) return;
    let current = true;
    fetchWorkspaceActivity(workspace, 100, undefined, { actions: ['task_completed'] })
      .then((page) => {
        if (!current) return;
        const found = new Map<string, { id: string; name: string }>();
        // Newest first: the first row of a task is the latest completion.
        for (const entry of page.items) if (entry.data?.task && !found.has(entry.data.task)) found.set(entry.data.task, { id: entry.actor, name: entry.actorName });
        setBy(found);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [workspace]);
  return by;
}

export function Logbook() {
  const all = useTaskList();
  const live = useLiveListIds();
  const lists = useTaskLists();
  const me = useAuthStore((s) => s.user?.id);
  const by = useCompletedBy();
  const [days, setDays] = useState(STEP_DAYS);
  const today = getTodayISO();
  const listsById = useMemo(() => new Map(lists.map((list) => [list.id, list])), [lists]);
  const groups = useMemo(() => logbookDays(inLiveLists(all, live), today, days), [all, live, today, days]);
  // Names are shown only when someone other than me completed something: a one-person workspace needs none.
  const shared = [...by.values()].some((p) => p.id !== me);
  const total = groups.reduce((sum, g) => sum + g.tasks.length, 0);

  return (
    <div className="flex flex-col gap-5 px-3.5 pb-4 pt-5 md:px-6 md:pb-28">
      <header className="flex flex-col gap-1">
        <h1 className="m-0 text-[28px] font-bold leading-9 tracking-[-0.025em] text-[var(--ink)]">Logbook</h1>
        <p className="text-sm text-[var(--ink-2)]">What was completed, by the day it was done. {total > 0 ? `${total} in the last ${days} days.` : ''}</p>
      </header>
      {groups.length === 0 ? (
        <EmptyState kind="clear" title="Nothing completed yet">
          Tasks you tick off are kept here, by day.
        </EmptyState>
      ) : (
        groups.map((group) => (
          <section key={group.day} aria-label={logbookDayLabel(group.day, today)} className="flex flex-col gap-1.5">
            <h2 className="m-0 flex items-baseline gap-2 text-[13px] font-semibold text-[var(--ink-2)]">
              {logbookDayLabel(group.day, today)}
              <span className="font-normal tabular-nums">{group.tasks.length}</span>
            </h2>
            <ul className="overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
              {group.tasks.map((task, index) => {
                const person = by.get(task.id);
                const list = listsById.get(task.list);
                return (
                  <li key={task.id} data-testid="logbook-row" data-task-id={task.id} className={`flex items-center gap-3 px-4 py-2.5 hover:bg-[var(--hover)] ${index < group.tasks.length - 1 ? 'border-b border-[var(--line)]' : ''}`}>
                    <TaskCheckbox
                      completed
                      priority={task.priority}
                      onChange={() => useTasksStore.getState().patchTasks([task.id], { completed: false, completedAt: undefined }, `Marked “${task.title}” not done`)}
                      label={`Mark “${task.title}” not done`}
                    />
                    <button type="button" onClick={() => openTaskInPanel(task.id)} className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
                      <span className="block truncate text-[14.5px] text-[var(--ink-2)]">{task.title}</span>
                      <span className="block truncate text-xs text-[var(--ink-2)]">
                        {dayjs(task.completedAt).format('HH:mm')}
                        {list ? ` · ${baseName(list)}` : ''}
                      </span>
                    </button>
                    {shared && person ? (
                      <span className="flex flex-none items-center gap-1.5 text-xs text-[var(--ink-2)]">
                        <PersonAvatar userId={person.id} name={person.name} size="sm" />
                        {person.id === me ? 'You' : person.name.split(' ')[0]}
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
      {total > 0 ? (
        <button type="button" onClick={() => setDays((d) => d + STEP_DAYS)} className="self-start rounded-[var(--radius-tab)] border border-[var(--line-2)] px-3.5 text-sm font-medium text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] h-11 md:h-9">
          Show earlier
        </button>
      ) : null}
    </div>
  );
}
