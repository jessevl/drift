/**
 * @file TasksLanding.tsx
 * @description The Tasks landing, `/tasks/$filter` (Inbox, Today, Upcoming, All tasks): the week strip (Today and Upcoming), the quick-add field, then the tasks of every live task list in groups (Overdue with its kicker in `--coral-ink`, Today, later dates), as a list, a board or a table. Tasks of a trashed list are not shown, and come back when the list is restored.
 * Ported from planneer@a73f6b2:frontend/src/views/TasksView.tsx
 *
 * A task list is a file with its own view (`TaskListView`, at `/i/$id`). The tools pill
 * carries sort, filter and the view modes; what the user picks is remembered on this device per view.
 * Used by: the `/tasks` routes.
 */
import { ScrollEdge } from './ScrollEdge';
import { getCurrentUserId } from '@/api/client';
import { useCallback, useMemo, useRef } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { toastSuccess } from '@frameer/components';
import { useTaskSavedViewsStore } from '@/stores/taskSavedViewsStore';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { EmptyState, type EmptyKind } from '@frameer/components/ui/EmptyState';
import type { TaskFilter } from '@/app/shell/views';
import { useTaskCounts } from '@/app/shell/taskCounts';
import { getTodayISO } from '@/lib/dateUtils';
import { getUniqueTags } from '@/lib/tagUtils';
import { applyTaskFilterOptions, inLiveLists, tasksOfLanding, todayCounts } from '@/stores/selectors/tasks';
import { useTaskList, useTasksStore } from '@/stores/tasksStore';
import { AgendaHeader } from './today/AgendaHeader';
import { AgendaView } from './today/AgendaView';
import { CompletedToday } from './today/CompletedToday';
import { workLeftMinutes } from './today/agendaLayout';
import { completedOn, weekLoad } from './today/weekLoad';
import { WeekLine } from './today/WeekLine';
import { WeekStrip } from './today/WeekStrip';
import { slippedTasks, weekSummary } from './logbook';
import { anchorOf } from '@/items/ui/anchor';
import { useSelectionStore } from '@/stores/selectionStore';
import { useTaskBulkStore } from '@/stores/taskBulkStore';
import { useUpcomingDayKeys } from './useUpcomingDayKeys';
import { QuickAdd } from './quickAdd/QuickAdd';
import { TaskCollection } from './TaskCollection';
import { useTaskViewTools } from './TaskViewTools';
import { TaskViewPills } from './TaskViewPills';
import { STAGE_STICKY } from '@/lib/stageScroll';
import { useLandingView } from './useLandingView';
import { useUpcomingDay } from './useUpcomingDay';
import { useRowsReady } from '@/lib/useRowsReady';
import { useInbox, useLiveListIds, useTaskLists } from './useTaskLists';
import { useTaskFindStore } from '@/stores/taskFindStore';
import { useRemoteLeaveStore } from '@/stores/remoteLeaveStore';
import { findTasks } from './findTasks';
import { FilteredEmpty } from './FilteredEmpty';
import { countActiveFilters, DEFAULT_TASK_FILTER_OPTIONS, type GroupBy } from './viewConfig';

const EMPTY: Record<TaskFilter, { kind: EmptyKind; title: string; text: string }> = {
  inbox: { kind: 'clear', title: 'Inbox zero', text: 'Tasks you add without a list land here. Type one above.' },
  today: { kind: 'clear', title: 'Nothing due today', text: 'Tasks due today or overdue show up here. Add one above.' },
  upcoming: { kind: 'recent', title: 'Nothing coming up', text: 'Tasks with a due date today or later show up here.' },
  all: { kind: 'tasks', title: 'No tasks yet', text: 'Add your first task above.' },
};

const TITLES: Record<TaskFilter, string> = { inbox: 'Inbox', today: 'Today', upcoming: 'Upcoming', all: 'All tasks' };

const GROUPINGS: GroupBy[] = ['none', 'date', 'priority', 'list', 'tag'];

export function TasksLanding({ filter, day, viewId }: { filter: TaskFilter; day?: string | undefined; viewId?: string | undefined }) {
  const isMobile = useIsMobile();
  const counts = useTaskCounts();
  const all = useTaskList();
  const lists = useTaskLists();
  const live = useLiveListIds();
  const inbox = useInbox();
  const { view, update, reset, saved } = useLandingView(filter, viewId);
  const navigate = useNavigate();
  const listRef = useRef<HTMLDivElement>(null);
  const today = getTodayISO();
  const me = getCurrentUserId() ?? '';
  const isToday = filter === 'today';
  const isUpcoming = filter === 'upcoming';
  // Today is the agenda (the hour timeline) and nothing else: it has no display switch.
  const agenda = isToday;
  const showStrip = (isToday || isUpcoming) && !isMobile;

  const liveTasks = useMemo(() => inLiveLists(all, live), [all, live]);
  // A task someone else just completed stays while its row leaves.
  const leaving = useRemoteLeaveStore((s) => s.byTask);
  const inView = useMemo(() => {
    const scoped = tasksOfLanding(liveTasks, filter, inbox?.id ?? null, today);
    return applyTaskFilterOptions(view.showCompleted ? scoped : scoped.filter((t) => !t.completed || leaving[t.id] !== undefined), view.filters, today, me);
  }, [liveTasks, leaving, filter, inbox, today, view.showCompleted, view.filters, me]);
  // A filter that hides everything is not an empty list: the empty state says which, and how to get the tasks back.
  const filterActive = countActiveFilters({ filters: view.filters, showCompleted: false }) > 0;
  const hiddenByFilter = useMemo(() => filterActive && tasksOfLanding(liveTasks, filter, inbox?.id ?? null, today).some((t) => view.showCompleted || !t.completed), [filterActive, liveTasks, filter, inbox, today, view.showCompleted]);
  const week = useMemo(() => (showStrip ? weekLoad(liveTasks, today) : []), [showStrip, liveTasks, today]);
  // The agenda keeps what is done on the timeline, so its day is every task of Today with the filters applied.
  const find = useTaskFindStore((s) => s.query);
  const agendaTasks = useMemo(() => (agenda ? findTasks(applyTaskFilterOptions(tasksOfLanding(liveTasks, 'today', null, today), view.filters, today, me), find) : []), [agenda, liveTasks, today, view.filters, me, find]);
  const doneToday = useMemo(() => (isToday ? completedOn(liveTasks, today).filter((t) => !(agenda && t.dueDate === today && t.dueTime !== undefined)) : []), [isToday, agenda, liveTasks, today]);
  const listsById = useMemo(() => new Map(lists.map((list) => [list.id, list])), [lists]);
  const tags = useMemo(() => getUniqueTags(liveTasks), [liveTasks]);

  // The rows are drawn a background render after the view (useRowsReady, in TaskCollection): a day in the URL is scrolled to once they are.
  const loaded = useTasksStore((s) => s.loaded);
  const rowsShown = useRowsReady(loaded ? `tasks:${filter}` : `tasks:${filter}:loading`);
  const { followed, scrollToDay } = useUpcomingDay(isUpcoming && !isMobile, day, listRef, rowsShown ? inView.length : -1);
  // Another day than today lives in Upcoming; the day is in the URL, so back and forward walk between days.
  const pickDay = (iso: string) => {
    if (isToday && iso === today) return;
    if (isUpcoming && iso === day) {
      scrollToDay(iso);
      return;
    }
    void navigate({ to: '/tasks/$filter', params: { filter: 'upcoming' }, search: { day: iso } });
  };

  const saveView = useMemo(
    () => ({
      name: saved?.name,
      onSave: (name: string) => {
        const created = useTaskSavedViewsStore.getState().add(name, filter, view);
        toastSuccess(`Saved view “${name}”`);
        void navigate({ to: '/tasks/$filter', params: { filter }, search: { view: created.id } });
      },
      onRename: (name: string) => saved && useTaskSavedViewsStore.getState().rename(saved.id, name),
      onDelete: () => {
        const store = useTaskSavedViewsStore.getState();
        const gone = saved;
        const index = store.views.findIndex((v) => v.id === gone?.id);
        if (gone) store.remove(gone.id);
        void navigate({ to: '/tasks/$filter', params: { filter } });
        return () => {
          if (!gone) return;
          useTaskSavedViewsStore.getState().restore(gone, index);
          void navigate({ to: '/tasks/$filter', params: { filter }, search: { view: gone.id } });
        };
      },
    }),
    [saved, filter, view, navigate],
  );
  // The Friday review: the week's slipped tasks become one selection and the bulk Due picker opens on it.
  const rescheduleSlipped = (button: HTMLElement) => {
    const ids = slippedTasks(liveTasks, today).map((t) => t.id);
    if (ids.length === 0) return;
    useSelectionStore.getState().setSelection(ids.map((id) => ({ type: 'task' as const, id })));
    useTaskBulkStore.getState().show('due', ids, anchorOf(button));
  };
  const summary = useMemo(() => (isUpcoming ? weekSummary(liveTasks, today) : { done: 0, slipped: 0 }), [isUpcoming, liveTasks, today]);
  // [ and ] walk the days; each step replaces the URL's day rather than filling the history.
  const stepDay = useCallback((iso: string) => void navigate({ to: '/tasks/$filter', params: { filter: 'upcoming' }, search: { day: iso }, replace: true }), [navigate]);
  useUpcomingDayKeys(isUpcoming, followed ?? day ?? today, today, stepDay);

  // Group, Sort, Filter and Find are in the docked bar; what comes back is the open panel, and on a phone Find for the end of the quick-add row.
  const tools = useTaskViewTools({ view, onChange: update, onReset: reset, tags, groupings: GROUPINGS, today: isToday, saveView: isToday ? undefined : saveView });
  // Today's title block (the ring, the date and the work left) is the same in the agenda, the list and the board.
  const todayNumbers = useMemo(() => todayCounts(isToday ? liveTasks : [], today), [isToday, liveTasks, today]);
  const workLeft = useMemo(() => (isToday ? workLeftMinutes(liveTasks, today) : 0), [isToday, liveTasks, today]);
  // The docked bar's crumb is the title of the other landings; the h1 stays for screen readers.
  const header = isToday ? <AgendaHeader counts={todayNumbers} workLeft={workLeft} /> : <h1 className="sr-only">{saved ? `${TITLES[filter]}: ${saved.name}` : TITLES[filter]}</h1>;
  const add = (
    <div className="relative flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <QuickAdd defaults={isToday ? { dueDate: today } : {}} filters={view.filters} />
      </div>
      {tools}
    </div>
  );
  const empty = EMPTY[filter];

  return (
    <div className="px-3.5 pb-4 pt-5 md:px-6 md:pb-28">
      {agenda ? (
        <div className="flex min-w-0 flex-col gap-3 md:gap-4">
          {isMobile ? <TaskViewPills active={filter} counts={counts} /> : null}
          <AgendaView
            tasks={agendaTasks}
            lists={listsById}
            todayISO={today}
            header={header}
            quickAdd={add}
            footer={<CompletedToday tasks={doneToday} lists={listsById} />}
          />
        </div>
      ) : (
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {isMobile ? <TaskViewPills active={filter} counts={counts} /> : null}
        {header}
        {showStrip ? (
          // In Upcoming the strip stays in view while the list scrolls, because it shows which day the list is at. It is the shared bar material with a soft lower edge: rows pass under it, not behind a hard line.
          <div className={isUpcoming ? `float-bar ${STAGE_STICKY} z-10 -mx-3.5 -mt-5 border-b-0 px-3.5 pb-3 pt-5 [mask-image:linear-gradient(to_bottom,#000_calc(100%-12px),transparent)] md:-mx-6 md:px-6` : ''}>
            <WeekStrip days={week} todayISO={today} selected={isUpcoming ? followed : null} onSelect={pickDay} />
          </div>
        ) : null}
        {/* The line's row is held (25 px, the height with its button) while the tasks load and when the week has nothing to say, so it appearing pushes the quick add and the list down by nothing. */}
        {isUpcoming ? (
          <div className="min-h-[25px]">
            <WeekLine done={summary.done} slipped={summary.slipped} onReschedule={rescheduleSlipped} />
          </div>
        ) : null}
        {add}
        <div ref={listRef}>
          <TaskCollection
            tasks={inView}
            view={view}
            sections={[]}
            lists={lists}
            showList={filter !== 'inbox'}
            selectionKey={`tasks:${filter}`}
            upcoming={isUpcoming}
            createDefaults={{}}
            empty={
              hiddenByFilter ? (
                <FilteredEmpty
                  viewName={saved?.name}
                  clearLabel={saved ? 'Show all tasks' : 'Clear filter'}
                  onClear={() => (saved ? void navigate({ to: '/tasks/$filter', params: { filter }, search: {} }) : update({ filters: DEFAULT_TASK_FILTER_OPTIONS }))}
                />
              ) : (
                <EmptyState kind={empty.kind} title={empty.title}>
                  {empty.text}
                </EmptyState>
              )
            }
          />
        </div>
        <ScrollEdge />
      </div>
      )}
    </div>
  );
}

