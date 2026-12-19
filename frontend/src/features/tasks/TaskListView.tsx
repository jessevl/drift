/**
 * @file TaskListView.tsx
 * @description The view of a `.dtasks` file at `/i/$id`: the quick-add field and the list's tasks as a list, a board or a table, with the list's sections as groups or columns. The presentation (mode, grouping, sort, filters, saved views) is kept in the file's document, so it follows the file to other devices.
 * Ported from planneer@a73f6b2:frontend/src/views/TasksView.tsx (the task page part)
 *
 * The sections of a list and its view settings are its document (`{sections, viewSettings}`). Opening a task shows it in
 * the side panel's Details tab. Tools are in the tools pill; "Manage sections" opens the section manager.
 * Used by: the item view slot of the `tasks` type (`/i/$id`).
 */
import { getCurrentUserId } from '@/api/client';
import { shownName } from '@/items/registry';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toastSuccess } from '@frameer/components';
import { getTodayISO } from '@/lib/dateUtils';
import { getUniqueTags } from '@/lib/tagUtils';
import { useItemById } from '@/items/useItemById';
import { useItemsStore } from '@/stores/itemsStore';
import { useRemoteLeaveStore } from '@/stores/remoteLeaveStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { applyTaskFilterOptions } from '@/stores/selectors/tasks';
import { useTaskListDoc, useTaskListDocStore } from '@/stores/taskListDocStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useTaskList } from '@/stores/tasksStore';
import { ScrollEdge } from './ScrollEdge';
import { useStageText } from '@/stores/stageStatsStore';
import { ListActivityLine } from './ListActivityLine';
import { QuickAdd } from './quickAdd/QuickAdd';
import { TaskCollection } from './TaskCollection';
import { useTaskViewTools } from './TaskViewTools';
import { useTaskLists } from './useTaskLists';
import { FilteredEmpty } from './FilteredEmpty';
import { countActiveFilters, DEFAULT_TASK_FILTER_OPTIONS, LIST_DEFAULTS, resolveTaskView, type GroupBy, type SavedTaskView, type TaskListSettings, type TaskView } from './viewConfig';

/** How long the list waits for its document before showing the tasks with the defaults (a document that cannot be read). */
const DOC_WAIT_MS = 4000;
const GROUPINGS: GroupBy[] = ['none', 'date', 'priority', 'section', 'tag'];

/** A list opened by a link from another workspace: it says so and offers the switch, instead of an empty list. */
function ListInOtherWorkspace({ workspaceId, name }: { workspaceId: string; name: string }) {
  const workspace = useWorkspaceStore((s) => s.workspaces.find((w) => w.id === workspaceId));
  return (
    <div data-testid="list-other-workspace" className="flex flex-col items-center gap-3 px-6 py-24 text-center">
      <p className="text-[15px] font-medium text-[var(--ink)]">{shownName(name, 'tasks')} is in {workspace ? `the workspace “${workspace.name}”` : 'another workspace'}</p>
      <p className="max-w-sm text-sm text-[var(--ink-2)]">{workspace ? 'Switch to it to see and add its tasks.' : 'You are not a member of it on this device.'}</p>
      {workspace ? (
        <button type="button" onClick={() => useWorkspaceStore.getState().setCurrentWorkspace(workspaceId)} className="h-10 rounded-full bg-[var(--color-button-primary-bg)] px-5 text-sm font-semibold text-[var(--color-button-primary-text)] hover:bg-[var(--color-button-primary-bg-hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          Switch to {workspace.name}
        </button>
      ) : null}
    </div>
  );
}

export function TaskListView({ itemId }: { itemId: string }) {
  const list = useItemsStore((s) => s.byId[itemId]);
  const fetched = useItemById(itemId);
  const currentWorkspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const doc = useTaskListDoc(itemId);
  const all = useTaskList();
  const lists = useTaskLists();
  const today = getTodayISO();
  const me = getCurrentUserId() ?? '';

  // The tasks arrive before the list's document (its sections decide the default grouping): showing them first would open ungrouped and regroup under the reader's eyes. They wait for the document, unless it does not come.
  const [gaveUpOn, setGaveUpOn] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setGaveUpOn(itemId), DOC_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [itemId]);
  const ready = doc !== null || gaveUpOn === itemId || !list;
  const sections = useMemo(() => doc?.sections ?? [], [doc]);
  const stored = doc?.settings;
  const view = useMemo<TaskView>(() => {
    const resolved = resolveTaskView(stored, { ...LIST_DEFAULTS, groupBy: sections.length > 0 ? 'section' : 'none' });
    // A board needs columns: without a grouping it uses the sections, or else the dates.
    return resolved.mode === 'board' && resolved.groupBy === 'none' ? { ...resolved, groupBy: sections.length > 0 ? 'section' : 'date' } : resolved;
  }, [stored, sections.length]);

  const update = useCallback(
    (patch: Partial<TaskListSettings>) => {
      const current = useTaskListDocStore.getState().docs[itemId]?.settings ?? {};
      void useTaskListDocStore.getState().update(itemId, { settings: { ...current, ...patch } });
    },
    [itemId],
  );
  const reset = useCallback(() => {
    const current = useTaskListDocStore.getState().docs[itemId]?.settings ?? {};
    void useTaskListDocStore.getState().update(itemId, { settings: current.savedViews ? { savedViews: current.savedViews } : {} });
  }, [itemId]);

  const saved = useMemo(() => {
    const savedViews = stored?.savedViews ?? [];
    return {
      views: savedViews,
      onApply: (s: SavedTaskView) => update({ ...s.view }),
      onDelete: (s: SavedTaskView) => update({ savedViews: savedViews.filter((v) => v.id !== s.id) }),
      onSave: (s: SavedTaskView) => {
        update({ savedViews: [...savedViews, { ...s, view }] });
        toastSuccess(`Saved view “${s.name}”`);
      },
    };
  }, [stored, update, view]);

  const mine = useMemo(() => all.filter((t) => t.list === itemId), [all, itemId]);
  // A task someone else just completed stays while its row leaves.
  const leaving = useRemoteLeaveStore((s) => s.byTask);
  const shown = useMemo(() => applyTaskFilterOptions(view.showCompleted ? mine : mine.filter((t) => !t.completed || leaving[t.id] !== undefined), view.filters, today, me), [mine, leaving, view.showCompleted, view.filters, today, me]);
  const tags = useMemo(() => getUniqueTags(mine), [mine]);
  // The status line counts the list's own tasks; the size of the list's file is no use to anyone here.
  const doneCount = mine.filter((t) => t.completed).length;
  useStageText(list ? `${mine.length - doneCount} open · ${doneCount} done` : null);

  // Group, Sort, Filter and Find are in the docked bar; on a phone Find comes back for the end of the quick-add row.
  const tools = useTaskViewTools({
    view,
    onChange: update,
    onReset: reset,
    tags,
    groupings: GROUPINGS,
    saved,
    onManageSections: () => useTaskUiStore.getState().openSectionManager(itemId),
  });

  if (!list && fetched && fetched.workspace && fetched.workspace !== currentWorkspace) return <ListInOtherWorkspace workspaceId={fetched.workspace} name={fetched.name} />;
  return (
    <div className="flex flex-col gap-4 px-6 pb-4 pt-5 md:pb-28">
      <header className="flex flex-col gap-3">
        <h1 className="m-0 truncate text-[28px] font-bold leading-9 tracking-[-0.025em] text-[var(--ink)]">{list ? shownName(list.name, list.type) : 'Task list'}</h1>
        <ListActivityLine listId={itemId} version={`${mine.length}:${mine.filter((t) => t.completed).length}`} />
      </header>
      <div className="relative flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <QuickAdd defaults={{ list: itemId }} filters={view.filters} />
        </div>
        {ready ? tools : null}
      </div>
      {ready ? (
      <TaskCollection
        tasks={shown}
        view={view}
        sections={sections}
        lists={lists}
        showList={false}
        selectionKey={`tasks:list:${itemId}`}
        createDefaults={{ list: itemId }}
        empty={
          mine.length > 0 && countActiveFilters({ filters: view.filters, showCompleted: false }) > 0 ? (
            <FilteredEmpty clearLabel="Clear filter" onClear={() => update({ filters: DEFAULT_TASK_FILTER_OPTIONS })} />
          ) : (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
            <p className="text-[15px] font-medium text-[var(--ink)]">No tasks in this list</p>
            <p className="max-w-sm text-sm text-[var(--ink-2)]">{mine.length > 0 ? 'The completed tasks are hidden. Turn on “Show completed tasks” in the filter to see them.' : 'Type a task above, or press N.'}</p>
          </div>
          )
        }
      />
      ) : (
        <div className="min-h-[50vh]" aria-busy="true" />
      )}
      <ScrollEdge />
    </div>
  );
}
