/**
 * @file tasks.ts
 * @description Pure selectors for tasks: which tasks a landing view shows (Inbox, Today, Upcoming, All), the counts of the Tasks pane, filtering by priority, tag and due date, sorting, grouping (date, priority, list, section, tag) and what a drop onto a group changes.
 * Ported from planneer@a73f6b2:frontend/src/lib/selectors.ts
 *
 * Tasks belong to a `.dtasks` file, so a view first keeps the tasks of lists that are live: the server keeps the tasks of
 * a trashed list, and they come back with the list. Due dates are `YYYY-MM-DD`. Group colors are CSS variables.
 * Used by: the Tasks pane counts, the task landing, the task list view and the task embed.
 */
import dayjs, { type Dayjs } from 'dayjs';
import { DATE_GROUPS, categorizeDateGroup, categorizeUpcomingGroup, dateGroupToDate, dayGroupKey, dayGroupLabel, dayOfGroupKey, upcomingDays, type DateGroupKey } from '@/lib/dateGroups';
import { mondayOf } from '@/lib/dateUtils';
import { parseTags } from '@/lib/tagUtils';
import type { Item } from '@/items/types';
import { shownName } from '@/items/registry';
import type { Priority, Section, Task } from '@/features/tasks/types';
import { ASSIGNEE_ME, type GroupBy, type LandingFilter, type SortDirection, type TaskFilterOptions, type TaskSortBy } from '@/features/tasks/viewConfig';

/** The key of the group of tasks without a tag. */
export const NO_TAG = '__no_tag__';
/** The key of the group of tasks without a section. */
export const NO_SECTION = 'unassigned';

// ============================================================================
// Which tasks a view shows
// ============================================================================

const dayOf = (due: string | undefined): string => (due ?? '').slice(0, 10);

/** The tasks of lists that are live (not trashed, not outside the workspace). */
export function inLiveLists(tasks: readonly Task[], liveLists: ReadonlySet<string>): Task[] {
  return tasks.filter((task) => liveLists.has(task.list));
}

/**
 * The open tasks a landing view shows: the inbox list's, those due today or earlier, those due today or later, or all of them.
 * Completed tasks are the view's choice (`showCompleted`), so they are handled by the caller.
 */
export function tasksOfLanding(tasks: readonly Task[], filter: LandingFilter, inboxId: string | null, today: string): Task[] {
  switch (filter) {
    case 'inbox':
      return tasks.filter((t) => inboxId !== null && t.list === inboxId);
    case 'today':
      return tasks.filter((t) => dayOf(t.dueDate) !== '' && dayOf(t.dueDate) <= today);
    case 'upcoming':
      return tasks.filter((t) => dayOf(t.dueDate) !== '' && dayOf(t.dueDate) >= today);
    case 'all':
      return [...tasks];
  }
}

/** The open tasks due today or before, the oldest due date first: the Agenda on Home and what the focus timer offers. */
export function selectDueTasks(tasks: readonly Task[], liveLists: ReadonlySet<string>, today: string): Task[] {
  const due = tasksOfLanding(inLiveLists(tasks, liveLists), 'today', null, today).filter((task) => !task.completed);
  return due.sort((a, b) => dayOf(a.dueDate).localeCompare(dayOf(b.dueDate)) || (a.order ?? 0) - (b.order ?? 0));
}

export interface TodayCounts {
  /** Open tasks due before today. */
  overdue: number;
  /** Open tasks due today. */
  left: number;
  /** Tasks completed today. */
  done: number;
  /** Open tasks Today shows: the overdue and the ones due today (the sidebar's Today count). */
  open: number;
}

/**
 * The one definition of "today" for every number the product shows: the sidebar counts `open`, Today's header says
 * "done · left · overdue", and Home says "left due today" with the overdue beside it. Pass the tasks of live lists.
 */
export function todayCounts(tasks: readonly Pick<Task, 'completed' | 'completedAt' | 'dueDate'>[], todayISO: string): TodayCounts {
  const counts: TodayCounts = { overdue: 0, left: 0, done: 0, open: 0 };
  for (const task of tasks) {
    if (task.completed) {
      if (task.completedAt && dayjs(task.completedAt).format('YYYY-MM-DD') === todayISO) counts.done += 1;
      continue;
    }
    const due = dayOf(task.dueDate);
    if (due === '') continue;
    if (due < todayISO) counts.overdue += 1;
    else if (due === todayISO) counts.left += 1;
  }
  counts.open = counts.overdue + counts.left;
  return counts;
}

export interface TaskCounts {
  inbox: number;
  today: number;
  upcoming: number;
  all: number;
  /** Of `today`, the ones due before today. */
  overdue: number;
  /** Open tasks per list id. */
  byList: Record<string, number>;
}

/** What the Today count holds, in words: "28 due today, 14 overdue" (the count is their sum, so a bare 42 reads as a disagreement with the 28 Today's header shows). */
export function todayCountLabel(counts: Pick<TaskCounts, 'today' | 'overdue'>): string {
  const due = counts.today - counts.overdue;
  return counts.overdue > 0 ? `${due} due today, ${counts.overdue} overdue` : `${due} due today`;
}

/** Open tasks of the live lists: in the inbox, due today or earlier (and of those, before today), due today or later, all of them, and per list. */
export function countTasks(tasks: readonly Pick<Task, 'list' | 'completed' | 'dueDate'>[], liveLists: ReadonlySet<string>, inboxId: string | null, today: string): TaskCounts {
  const counts: TaskCounts = { inbox: 0, today: 0, upcoming: 0, all: 0, overdue: 0, byList: {} };
  for (const task of tasks) {
    if (task.completed || !liveLists.has(task.list)) continue;
    counts.all += 1;
    counts.byList[task.list] = (counts.byList[task.list] ?? 0) + 1;
    if (inboxId !== null && task.list === inboxId) counts.inbox += 1;
    const due = dayOf(task.dueDate);
    if (due === '') continue;
    if (due <= today) counts.today += 1;
    if (due < today) counts.overdue += 1;
    if (due >= today) counts.upcoming += 1;
  }
  return counts;
}

// ============================================================================
// Filtering and tags
// ============================================================================

/** Monday to Sunday of the week that holds `todayISO`. */
export function thisWeekRange(todayISO: string): [string, string] {
  const start = mondayOf(dayjs(todayISO));
  return [start.format('YYYY-MM-DD'), start.add(6, 'day').format('YYYY-MM-DD')];
}

/** Applies the priority, tag, assignee and due-date filters. */
/** `me` is the signed-in user's id, what the `ASSIGNEE_ME` entry of the assignee filter stands for. */
export function applyTaskFilterOptions(tasks: Task[], opts: TaskFilterOptions, todayISO: string, me: string): Task[] {
  let result = tasks;
  if (opts.priorities.length > 0) result = result.filter((t) => t.priority !== undefined && opts.priorities.includes(t.priority));
  if (opts.tags.length > 0) {
    result = result.filter((t) => {
      const own = parseTags(t.tag);
      return opts.tags.some((tag) => own.includes(tag));
    });
  }
  if (opts.assignees.length > 0) {
    const who = opts.assignees.map((a) => (a === ASSIGNEE_ME ? me : a));
    result = result.filter((t) => t.assignee !== undefined && t.assignee !== '' && who.includes(t.assignee));
  }
  switch (opts.dueDateFilter) {
    case 'this_week': {
      const [from, to] = thisWeekRange(todayISO);
      result = result.filter((t) => dayOf(t.dueDate) >= from && dayOf(t.dueDate) <= to && dayOf(t.dueDate) !== '');
      break;
    }
    case 'next_7': {
      const to = dayjs(todayISO).add(6, 'day').format('YYYY-MM-DD');
      result = result.filter((t) => dayOf(t.dueDate) !== '' && dayOf(t.dueDate) >= todayISO && dayOf(t.dueDate) <= to);
      break;
    }
    case 'has_due':
      result = result.filter((t) => !!t.dueDate);
      break;
    case 'no_due':
      result = result.filter((t) => !t.dueDate);
      break;
    case 'overdue':
      result = result.filter((t) => dayOf(t.dueDate) !== '' && dayOf(t.dueDate) < todayISO);
      break;
    case 'all':
      break;
  }
  return result;
}

/** How many open tasks of live lists a saved landing view shows (its filters applied). */
export function countSavedView(tasks: readonly Task[], liveLists: ReadonlySet<string>, inboxId: string | null, today: string, base: LandingFilter, view: { showCompleted: boolean; filters: TaskFilterOptions }, me: string): number {
  const live = tasks.filter((t) => liveLists.has(t.list));
  const scoped = tasksOfLanding(live, base, inboxId, today).filter((t) => view.showCompleted || !t.completed);
  return applyTaskFilterOptions(scoped, view.filters, today, me).length;
}

/** Every tag used by the tasks, sorted. */
export function collectTaskTags(tasks: readonly Task[]): string[] {
  const tags = new Set<string>();
  for (const task of tasks) parseTags(task.tag).forEach((tag) => tags.add(tag));
  return [...tags].sort();
}

// ============================================================================
// Sorting
// ============================================================================

/** Rank of a priority: 1 is the most urgent. Tasks without one have no rank and always sort last. */
const PRIORITY_RANK: Record<string, number> = { High: 1, Medium: 2, Low: 3 };

/** Sorts by a field, with the manual order as the tiebreak (always ascending, so a dragged position holds), then title and id. Returns a new array. */
export function sortTasks(tasks: readonly Task[], sortBy: TaskSortBy, direction: SortDirection = 'asc'): Task[] {
  return [...tasks].sort((a, b) => {
    let compare = 0;
    switch (sortBy) {
      case 'date':
        // Tasks without dates go last.
        if (!a.dueDate && !b.dueDate) compare = 0;
        else if (!a.dueDate) compare = 1;
        else if (!b.dueDate) compare = -1;
        else compare = dayjs(a.dueDate).valueOf() - dayjs(b.dueDate).valueOf();
        break;
      case 'priority':
        // Ascending is High first; no priority is last whichever way it is sorted.
        {
          const ra = PRIORITY_RANK[a.priority ?? ''];
          const rb = PRIORITY_RANK[b.priority ?? ''];
          if (ra === undefined && rb === undefined) compare = 0;
          else if (ra === undefined) return 1;
          else if (rb === undefined) return -1;
          else compare = ra - rb;
        }
        break;
      case 'title':
        compare = (a.title || '').localeCompare(b.title || '');
        break;
      case 'created':
        compare = dayjs(a.created).valueOf() - dayjs(b.created).valueOf();
        break;
      case 'tag':
        if (!a.tag && !b.tag) compare = 0;
        else if (!a.tag) compare = 1;
        else if (!b.tag) compare = -1;
        else compare = a.tag.localeCompare(b.tag);
        break;
    }
    const primary = direction === 'asc' ? compare : -compare;
    if (primary !== 0) return primary;
    // Inside a day, timed tasks go in time order and timeless ones after, whichever way the days are sorted.
    if (sortBy === 'date' && a.dueDate) {
      const ta = a.dueTime ?? Number.POSITIVE_INFINITY;
      const tb = b.dueTime ?? Number.POSITIVE_INFINITY;
      if (ta !== tb) return ta < tb ? -1 : 1;
    }
    const byOrder = (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER);
    if (byOrder !== 0) return byOrder;
    // Tasks of different lists can share an order; without a last key their order would follow load order.
    return (a.title || '').localeCompare(b.title || '') || a.id.localeCompare(b.id);
  });
}

// ============================================================================
// Grouping
// ============================================================================

export interface TaskGroup {
  /** What a drop onto the group and a "+" on its header refer to (`computeTaskDropUpdates`). */
  key: string;
  label: string;
  tasks: Task[];
  /** A CSS color (a variable), when the group has one. */
  color?: string;
}

/** What grouping can name: the lists (for "by list") and the sections of the open list (for "by section"). */
export interface GroupContext {
  lists: readonly Item[];
  sections: readonly Section[];
  /** Upcoming: the date groups are a section for every day up to Sunday, then next week, later and not planned. */
  upcoming?: boolean;
}

/**
 * Groups tasks, in the order the groups are shown. The fixed sets (dates, priorities, the sections of a list) keep their
 * empty groups, so a board shows every column and a drop can land anywhere; the views leave out the empty ones they do not want.
 */
export function groupTasksBy(tasks: readonly Task[], groupBy: GroupBy, today: Dayjs, context: GroupContext): TaskGroup[] {
  const groups: TaskGroup[] = [];
  const byKey = new Map<string, TaskGroup>();
  const add = (key: string, label: string, color?: string): TaskGroup => {
    const group: TaskGroup = { key, label, tasks: [], ...(color ? { color } : {}) };
    groups.push(group);
    byKey.set(key, group);
    return group;
  };
  const put = (key: string, fallback: string, task: Task) => (byKey.get(key) ?? add(key, fallback)).tasks.push(task);

  switch (groupBy) {
    case 'date':
      if (context.upcoming) {
        const { days, nextWeek } = upcomingDays(today);
        add('overdue', 'Overdue');
        add('today', 'Today');
        for (const day of days) add(dayGroupKey(day), dayGroupLabel(day, today));
        if (nextWeek) add('nextWeek', 'Next week');
        add('later', 'Later');
        add('notPlanned', 'Not planned');
        for (const task of tasks) put(categorizeUpcomingGroup(task.dueDate, today), '', task);
        break;
      }
      for (const group of DATE_GROUPS) add(group.key, group.label);
      for (const task of tasks) put(categorizeDateGroup(task.dueDate, today), '', task);
      break;

    case 'priority':
      add('high', 'High priority', 'var(--priority-high)');
      add('medium', 'Medium priority', 'var(--priority-medium)');
      add('low', 'Low priority', 'var(--priority-low)');
      add('none', 'No priority');
      for (const task of tasks) put(task.priority?.toLowerCase() ?? 'none', 'No priority', task);
      break;

    case 'list':
      for (const list of context.lists) add(list.id, shownName(list.name, list.type));
      for (const task of tasks) put(task.list, 'Unknown list', task);
      break;

    case 'section':
      // Tasks that are in no section come first: they are what still needs sorting.
      add(NO_SECTION, 'No section');
      for (const section of context.sections) add(section.id, section.name, section.color);
      for (const task of tasks) put(task.sectionId && byKey.has(task.sectionId) ? task.sectionId : NO_SECTION, 'No section', task);
      break;

    case 'tag':
      for (const tag of collectTaskTags(tasks)) add(tag, tag);
      add(NO_TAG, 'No tag');
      for (const task of tasks) put(parseTags(task.tag)[0] ?? NO_TAG, 'No tag', task);
      break;

    case 'none':
      add('all', 'All tasks').tasks.push(...tasks);
      break;
  }

  return groups;
}

/** Sorts the tasks inside every group. */
export function sortTasksWithinGroups(groups: readonly TaskGroup[], sortBy: TaskSortBy, direction: SortDirection = 'asc'): TaskGroup[] {
  return groups.map((group) => ({ ...group, tasks: sortTasks(group.tasks, sortBy, direction) }));
}

/**
 * The changes that moving a task into a group makes, or null when it is in that group already (so a reorder inside a
 * date group does not snap the due date to the group's anchor).
 */
export function computeTaskDropUpdates(task: Task, targetGroup: string, groupBy: GroupBy, today: Dayjs, upcoming = false): Partial<Task> | null {
  switch (groupBy) {
    case 'date': {
      const day = dayOfGroupKey(targetGroup);
      if (day) return dayOf(task.dueDate) === day ? null : { dueDate: day };
      if ((upcoming ? categorizeUpcomingGroup(task.dueDate, today) : categorizeDateGroup(task.dueDate, today)) === targetGroup) return null;
      return { dueDate: dateGroupToDate(targetGroup as DateGroupKey, today, upcoming) };
    }
    case 'priority': {
      if ((task.priority?.toLowerCase() ?? 'none') === targetGroup) return null;
      const next: Priority | undefined = targetGroup === 'high' ? 'High' : targetGroup === 'medium' ? 'Medium' : targetGroup === 'low' ? 'Low' : undefined;
      return { priority: next };
    }
    case 'list':
      if (task.list === targetGroup) return null;
      return { list: targetGroup, sectionId: undefined };
    case 'section': {
      const target = targetGroup === NO_SECTION ? undefined : targetGroup;
      if ((task.sectionId || undefined) === target) return null;
      return { sectionId: target };
    }
    case 'tag': {
      const current = parseTags(task.tag)[0] ?? NO_TAG;
      if (current === targetGroup) return null;
      return { tag: targetGroup === NO_TAG ? undefined : targetGroup };
    }
    case 'none':
      return null;
  }
}

// ============================================================================
// Preview
// ============================================================================

export interface TaskListStats {
  open: number;
  overdue: number;
  done: number;
}

/** Open, overdue and done counts of one list's tasks. */
export function taskListStats(tasks: readonly Pick<Task, 'completed' | 'dueDate'>[], today: string): TaskListStats {
  const stats: TaskListStats = { open: 0, overdue: 0, done: 0 };
  for (const task of tasks) {
    if (task.completed) stats.done += 1;
    else {
      stats.open += 1;
      if (dayOf(task.dueDate) !== '' && dayOf(task.dueDate) < today) stats.overdue += 1;
    }
  }
  return stats;
}

/** The next open tasks: by due date (undated last), then manual order. */
export function nextTasks(tasks: readonly Task[], limit: number): Task[] {
  return sortTasks(tasks.filter((t) => !t.completed), 'date', 'asc').slice(0, limit);
}
