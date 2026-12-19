/**
 * @file taskViewMenus.tsx
 * @description The menus of the tasks tools pill, as lists of entries: Sort (field and direction), Filter (priority, tags, due date, show completed) and View (group by, manage sections, reset; the modes are the docked bar's switch). Pure builders, so they are tested; `useTaskViewTools` puts them in the tools pill.
 * Merged from planneer@a73f6b2:frontend/src/components/layout/SortFilterViewBar.tsx and components/layout/ViewSwitcher.tsx
 *
 * Used by: the tasks landing and the task list view.
 */
import { ArrowDown, ArrowUp, RotateCcw, Rows3 } from '@/items/icons/lucide';
import { menuIcon } from '@/items/children/viewModes';
import type { MenuEntry } from '@/items/ui/MenuList';
import { TagDot } from '@/items/ui/TagBadge';
import { PRIORITIES } from './ui/priority';
import { getCurrentUserId } from '@/api/client';
import {
  ASSIGNEE_ME,
  type DueDateFilter,
  type GroupBy,
  type TaskFilterOptions,
  type TaskSortBy,
  type TaskView,
} from './viewConfig';

type OnChange = (patch: Partial<TaskView>) => void;

export const SORT_LABELS: Record<TaskSortBy, string> = { date: 'Due date', priority: 'Priority', title: 'Title', created: 'Created', tag: 'Tag' };
export const GROUP_LABELS: Record<GroupBy, string> = { none: 'No grouping', date: 'Due date', priority: 'Priority', list: 'List', section: 'Section', tag: 'Tag' };
const DUE_LABELS: Record<DueDateFilter, string> = { all: 'Any date', has_due: 'Has a due date', no_due: 'No due date', overdue: 'Overdue', this_week: 'This week', next_7: 'Next 7 days' };

export function sortEntries(view: TaskView, onChange: OnChange): MenuEntry[] {
  const fields = Object.keys(SORT_LABELS) as TaskSortBy[];
  return [
    ...fields.map((by): MenuEntry => ({ id: `sort-${by}`, label: SORT_LABELS[by], checked: view.sortBy === by, onSelect: () => onChange({ sortBy: by }) })),
    {
      id: 'sort-dir',
      label: view.sortDirection === 'asc' ? 'Ascending' : 'Descending',
      icon: menuIcon(view.sortDirection === 'asc' ? ArrowUp : ArrowDown),
      divider: true,
      keepOpen: true,
      onSelect: () => onChange({ sortDirection: view.sortDirection === 'asc' ? 'desc' : 'asc' }),
    },
  ];
}

function toggled<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export interface FilterMember {
  id: string;
  name: string;
}

/** "Assigned to me" (the `me` entry, so a view works for every person), then the other people of the workspace. */
function assigneeEntries(assignees: readonly string[], members: readonly FilterMember[], set: (patch: Partial<TaskFilterOptions>) => void): MenuEntry[] {
  if (members.length <= 1 && assignees.length === 0) return [];
  const me = getCurrentUserId();
  const mine = assignees.includes(ASSIGNEE_ME) || (me !== null && assignees.includes(me));
  const others = members.filter((member) => member.id !== me);
  return [
    {
      id: 'assignee-me',
      label: 'Assigned to me',
      checked: mine,
      multi: true,
      heading: 'Assignee',
      divider: true,
      onSelect: () => set({ assignees: mine ? assignees.filter((a) => a !== ASSIGNEE_ME && a !== me) : [...assignees, ASSIGNEE_ME] }),
    },
    ...others.map((member): MenuEntry => ({
      id: `assignee-${member.id}`,
      label: member.name,
      checked: assignees.includes(member.id),
      multi: true,
      onSelect: () => set({ assignees: toggled(assignees, member.id) }),
    })),
  ];
}

export function filterEntries(view: TaskView, tags: readonly string[], onChange: OnChange, members: readonly FilterMember[] = []): MenuEntry[] {
  const { filters } = view;
  const set = (patch: Partial<TaskView['filters']>) => onChange({ filters: { ...filters, ...patch } });
  return [
    // Due date leads: "This week" is the filter most used and a long tag list would push it out of sight.
    ...(Object.keys(DUE_LABELS) as DueDateFilter[]).map((due, index): MenuEntry => ({
      id: `due-${due}`,
      label: DUE_LABELS[due],
      checked: filters.dueDateFilter === due,
      // One date at a time, but the menu stays open for the next filter: Done, Escape or a click outside closes it.
      keepOpen: true,
      ...(index === 0 ? { heading: 'Due date' } : {}),
      onSelect: () => set({ dueDateFilter: due }),
    })),
    ...PRIORITIES.map((priority, index): MenuEntry => ({
      id: `priority-${priority}`,
      label: priority,
      checked: filters.priorities.includes(priority),
      multi: true,
      ...(index === 0 ? { heading: 'Priority', divider: true } : {}),
      onSelect: () => set({ priorities: toggled(filters.priorities, priority) }),
    })),
    ...tags.map((tag, index): MenuEntry => ({
      id: `tag-${tag}`,
      label: tag,
      icon: <TagDot tag={tag} />,
      checked: filters.tags.includes(tag),
      multi: true,
      ...(index === 0 ? { heading: 'Tags', divider: true } : {}),
      onSelect: () => set({ tags: toggled(filters.tags, tag) }),
    })),
    // Only a workspace with other people has someone to filter by (and a view that already filters on "me" can undo it).
    ...assigneeEntries(filters.assignees, members, set),
    { id: 'completed', label: 'Show completed tasks', checked: view.showCompleted, multi: true, divider: true, onSelect: () => onChange({ showCompleted: !view.showCompleted }) },
  ];
}

export interface ViewEntryOptions {
  view: TaskView;
  onChange: OnChange;
  /** The groupings this view offers (a list offers sections, the landing views lists). */
  groupings: readonly GroupBy[];
  onManageSections?: (() => void) | undefined;
  onReset: () => void;
}

export function viewEntries({ view, onChange, groupings, onManageSections, onReset }: ViewEntryOptions): MenuEntry[] {
  const groups = groupings.map((groupBy, index): MenuEntry => ({
    id: `group-${groupBy}`,
    label: GROUP_LABELS[groupBy],
    checked: view.groupBy === groupBy,
    ...(index === 0 ? { heading: 'Group by' } : {}),
    onSelect: () => onChange({ groupBy }),
  }));
  return [
    ...groups,
    ...(onManageSections ? [{ id: 'sections', label: 'Manage sections…', icon: menuIcon(Rows3), divider: true, onSelect: onManageSections } satisfies MenuEntry] : []),
    { id: 'reset', label: 'Reset view', icon: menuIcon(RotateCcw), divider: !onManageSections, onSelect: onReset },
  ];
}
