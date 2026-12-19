/**
 * @file viewConfig.ts
 * @description How a set of tasks is presented: the mode (agenda, list, board), grouping, sort, filters and whether completed tasks show, with the defaults of each landing view (Inbox, Today, Upcoming, All) and a defensive reader for what a task list's `doc.viewSettings` holds. Saved views are named copies of the presentation.
 * Based on planneer@a73f6b2:frontend/src/types/view.ts, types/savedView.ts and stores/navigationStore.ts (the task view defaults)
 *
 * The page-only parts (page filters, excerpts) are gone. A task list keeps its settings in the `viewSettings` of its
 * document so they follow the file to other devices; the landing views keep theirs on this device.
 * Used by: the task selectors, the task views and their tools.
 */
import type { Priority } from './types';

/** `agenda` (the hour timeline) exists for Today only; anywhere else it reads as a list. The old `table` reads as a list. */
export type TaskViewMode = 'agenda' | 'list' | 'board';
export const TASK_VIEW_MODES: readonly TaskViewMode[] = ['agenda', 'list', 'board'];

export type GroupBy = 'none' | 'date' | 'priority' | 'list' | 'section' | 'tag';
export const GROUP_BY_VALUES: readonly GroupBy[] = ['none', 'date', 'priority', 'list', 'section', 'tag'];

export type TaskSortBy = 'date' | 'priority' | 'title' | 'created' | 'tag';
export const TASK_SORT_VALUES: readonly TaskSortBy[] = ['date', 'priority', 'title', 'created', 'tag'];

export type SortDirection = 'asc' | 'desc';

export type DueDateFilter = 'all' | 'has_due' | 'no_due' | 'overdue' | 'this_week' | 'next_7';
const DUE_FILTERS: readonly DueDateFilter[] = ['all', 'has_due', 'no_due', 'overdue', 'this_week', 'next_7'];

/** In `assignees`: the signed-in person (never a stored user id). */
export const ASSIGNEE_ME = 'me';

/** Active filter criteria. An empty list means no filter on that criterion. */
export interface TaskFilterOptions {
  priorities: Priority[];
  tags: string[];
  /** User ids of the people the task is assigned to; `ASSIGNEE_ME` stands for whoever is looking, so a view works for every person and in every workspace. */
  assignees: string[];
  dueDateFilter: DueDateFilter;
}

export const DEFAULT_TASK_FILTER_OPTIONS: TaskFilterOptions = { priorities: [], tags: [], assignees: [], dueDateFilter: 'all' };

/** The presentation of a set of tasks, with every default filled in. */
export interface TaskView {
  mode: TaskViewMode;
  groupBy: GroupBy;
  showCompleted: boolean;
  sortBy: TaskSortBy;
  sortDirection: SortDirection;
  filters: TaskFilterOptions;
}

/** A named presentation the user can come back to. */
export interface SavedTaskView {
  id: string;
  name: string;
  order: number;
  view: TaskView;
}

/** What `doc.viewSettings` of a task list holds: the view, plus its saved views. */
export interface TaskListSettings extends Partial<TaskView> {
  savedViews?: SavedTaskView[];
}

/** The landing views. */
export type LandingFilter = 'inbox' | 'today' | 'upcoming' | 'all';

const BASE: TaskView = { mode: 'list', groupBy: 'none', showCompleted: false, sortBy: 'date', sortDirection: 'asc', filters: DEFAULT_TASK_FILTER_OPTIONS };

/** Where each landing view starts, until the user changes it. */
export const LANDING_DEFAULTS: Record<LandingFilter, TaskView> = {
  inbox: { ...BASE, groupBy: 'priority', sortBy: 'date', sortDirection: 'asc' },
  today: { ...BASE, mode: 'agenda', groupBy: 'date', sortBy: 'priority', sortDirection: 'asc' },
  upcoming: { ...BASE, groupBy: 'date', sortBy: 'date', sortDirection: 'asc' },
  all: { ...BASE, groupBy: 'list', sortBy: 'priority', sortDirection: 'asc' },
};

/** A task list starts as a plain list, grouped by section once it has any. */
export const LIST_DEFAULTS: TaskView = { ...BASE, sortBy: 'date', sortDirection: 'asc' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readFilters(value: unknown): TaskFilterOptions | undefined {
  if (!isRecord(value)) return undefined;
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const priorities = strings(value.priorities).filter((p): p is Priority => p === 'Low' || p === 'Medium' || p === 'High');
  // Older data stored comma-joined strings as one entry; split them into single tags.
  const tags = strings(value.tags).flatMap((t) => t.split(',').map((s) => s.trim()).filter(Boolean));
  const dueDateFilter = DUE_FILTERS.find((d) => d === value.dueDateFilter) ?? 'all';
  return { priorities, tags, assignees: strings(value.assignees), dueDateFilter };
}

function readView(value: Record<string, unknown>): Partial<TaskView> {
  const view: Partial<TaskView> = {};
  // Stored views may name the board `kanban`, or a `table`, which is shown as a list with the same groups.
  const mode = value.mode === 'kanban' ? 'board' : value.mode === 'table' ? 'list' : TASK_VIEW_MODES.find((m) => m === value.mode);
  if (mode) view.mode = mode;
  const groupBy = GROUP_BY_VALUES.find((g) => g === value.groupBy);
  if (groupBy) view.groupBy = groupBy;
  if (typeof value.showCompleted === 'boolean') view.showCompleted = value.showCompleted;
  const sortBy = TASK_SORT_VALUES.find((s) => s === value.sortBy);
  if (sortBy) view.sortBy = sortBy;
  if (value.sortDirection === 'asc' || value.sortDirection === 'desc') view.sortDirection = value.sortDirection;
  const filters = readFilters(value.filters);
  if (filters) view.filters = filters;
  return view;
}

/** Reads stored settings of unknown shape; whatever is not understood is ignored field by field. */
export function readTaskListSettings(value: unknown): TaskListSettings {
  if (!isRecord(value)) return {};
  const settings: TaskListSettings = readView(value);
  if (Array.isArray(value.savedViews)) {
    const views: SavedTaskView[] = [];
    for (const raw of value.savedViews) {
      if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.name !== 'string' || !isRecord(raw.view)) continue;
      views.push({ id: raw.id, name: raw.name, order: typeof raw.order === 'number' ? raw.order : views.length, view: { ...LIST_DEFAULTS, ...readView(raw.view) } });
    }
    settings.savedViews = views.sort((a, b) => a.order - b.order);
  }
  return settings;
}

/** The presentation with the defaults of `base` filled in. */
export function resolveTaskView(stored: Partial<TaskView> | undefined, base: TaskView): TaskView {
  return { ...base, ...stored, filters: stored?.filters ?? base.filters };
}

/** How many filter criteria are active, for the dot on the filter tool; showing completed tasks counts as one. */
export function countActiveFilters(view: Pick<TaskView, 'filters' | 'showCompleted'>): number {
  const { filters } = view;
  return Number(filters.priorities.length > 0) + Number(filters.tags.length > 0) + Number(filters.assignees.length > 0) + Number(filters.dueDateFilter !== 'all') + Number(view.showCompleted);
}

/**
 * What a new task takes from the active filters so it stays visible: the tags, a single priority, and today for "has a
 * due date".
 */
export function filterToDefaults(filters: TaskFilterOptions, todayISO: string, me = ''): { dueDate?: string; tag?: string; priority?: Priority; assignee?: string } {
  const out: { dueDate?: string; tag?: string; priority?: Priority; assignee?: string } = {};
  if (filters.dueDateFilter === 'has_due') out.dueDate = todayISO;
  if (filters.tags.length > 0) out.tag = filters.tags.join(', ');
  const [only] = filters.priorities;
  if (filters.priorities.length === 1 && only) out.priority = only;
  // One person (or "me"): the task is theirs, so it shows.
  const [who] = filters.assignees;
  const assignee = who === ASSIGNEE_ME ? me : who;
  if (filters.assignees.length === 1 && assignee) out.assignee = assignee;
  return out;
}

/** A new saved view id (client-generated). */
export function newSavedViewId(): string {
  return `sv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
