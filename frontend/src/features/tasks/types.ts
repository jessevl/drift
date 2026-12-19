/**
 * @file types.ts
 * @description The task as the UI sees it, with recurrence and subtasks, and the two conversions to and from the `tasks` record: `taskFromRecord` reads what the server or IndexedDB holds defensively, `recordUpdates` turns a change into record fields (a cleared field is sent as its empty value, because a missing field would leave the old one on the server).
 * Ported from planneer@a73f6b2:frontend/src/types/task.ts
 *
 * `list` (the `.dtasks` file a task belongs to) replaces `parentPageId`; a task always has one, and the Inbox is the system file `Tasks/Inbox.dtasks`.
 * Recurrence is pattern-based: the pattern lives on the task, and completing it creates the next instance with the next
 * due date (see `tasksStore`), so no future instances are pre-generated. The old `recurringParentId` is gone: the `tasks`
 * collection has no field for it.
 * A time of day (`dueTime`) and a length (`durationMinutes`) are optional and ride on the due date: no date, no time.
 * Used by: the tasks store, selectors and every task component.
 */
import type { TaskRecord } from '@/api/taskRecordsApi';
import { ITEM_TYPES, type ItemType } from '@/generated/itemTypes';

/** A lightweight checklist item, stored inside its task. */
export interface Subtask {
  id: string;
  title: string;
  completed: boolean;
}

export type Priority = 'Low' | 'Medium' | 'High';

export type RecurrenceType = 'daily' | 'weekly' | 'monthly' | 'yearly';

export type RecurrenceEndType = 'never' | 'date' | 'count';

/** For monthly recurrence: the same day number (the 15th) or the same weekday position (the 2nd Tuesday). */
export type MonthlyType = 'dayOfMonth' | 'dayOfWeek';

/**
 * When a task repeats. Examples: daily `{ type: 'daily', interval: 1, endType: 'never' }`; every 2 weeks
 * `{ type: 'weekly', interval: 2 }`; weekdays `{ type: 'weekly', interval: 1, weekDays: [1,2,3,4,5] }`.
 */
export interface RecurrencePattern {
  type: RecurrenceType;
  /** Every N days, weeks, months or years. */
  interval: number;
  /** For weekly: the days of the week (0 is Sunday). Without them, the weekday of the anchor date. */
  weekDays?: number[];
  monthlyType?: MonthlyType;
  endType: RecurrenceEndType;
  /** For the `date` end: stop after this date. */
  endDate?: string;
  /** For the `count` end: the total number of occurrences. */
  endCount?: number;
  /** How many times the series has been completed. */
  completedCount?: number;
  /** The original due date, the anchor for future dates; it keeps the day or weekday over many completions. */
  anchorDate: string;
}

/** An item (of any type) or another task that a task links to. `title` is the name when the link was made, for an item this device does not hold. */
export interface LinkedItem {
  /** `row`: the record of a base the task was made from ("From <base> › <record>"). */
  type: ItemType | 'task' | 'row';
  id: string;
  title: string;
  /** The base of a `row` link. */
  base?: string;
}

export interface Task {
  id: string;
  workspace?: string;
  /** The `.dtasks` item the task belongs to. */
  list: string;
  title: string;
  description?: string;
  /** `YYYY-MM-DD`. */
  dueDate?: string;
  /** Time of day on `dueDate`, in minutes after midnight (0 to 1439); absent for an "anytime" task. */
  dueTime?: number;
  /** Planned length in minutes; absent when the task has none (the agenda draws it at the default length). */
  durationMinutes?: number;
  priority?: Priority;
  /** A section of the list (a board column). */
  sectionId?: string;
  completed: boolean;
  /** ISO time the task was completed. */
  completedAt?: string;
  subtasks?: Subtask[];
  recurrence?: RecurrencePattern;
  /** Whether the next instance gets the subtasks again, reset. Default: yes. */
  copySubtasksOnRecur?: boolean;
  /** Comma-joined tags. */
  tag?: string;
  linkedItems?: LinkedItem[];
  /** The user id of the person the task is assigned to. */
  assignee?: string;
  /** Position for manual ordering. */
  order?: number;
  created?: string;
  updated?: string;
}

/** A section of a task list: a column on the board, a group in the list. */
export interface Section {
  id: string;
  name: string;
  order: number;
  color?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The sections in a task list's document, in order. The starter content gives none an `order`, so position counts then. */
export function readSections(doc: unknown): Section[] {
  const raw = isRecord(doc) ? doc.sections : undefined;
  if (!Array.isArray(raw)) return [];
  const sections = raw.flatMap((s, index): Section[] => {
    if (!isRecord(s) || typeof s.id !== 'string' || typeof s.name !== 'string') return [];
    const section: Section = { id: s.id, name: s.name, order: typeof s.order === 'number' ? s.order : index };
    if (typeof s.color === 'string' && s.color) section.color = s.color;
    return [section];
  });
  return sections.sort((a, b) => a.order - b.order);
}

function readSubtasks(value: unknown): Subtask[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const subtasks = value.flatMap((raw): Subtask[] =>
    isRecord(raw) && typeof raw.id === 'string' && typeof raw.title === 'string' ? [{ id: raw.id, title: raw.title, completed: raw.completed === true }] : [],
  );
  return subtasks.length > 0 ? subtasks : undefined;
}

function isLinkedType(value: unknown): value is LinkedItem['type'] {
  return value === 'task' || value === 'row' || (ITEM_TYPES as readonly unknown[]).includes(value);
}

function readLinkedItems(value: unknown): LinkedItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const links = value.flatMap((raw): LinkedItem[] =>
    isRecord(raw) && isLinkedType(raw.type) && typeof raw.id === 'string'
      ? [{ type: raw.type, id: raw.id, title: typeof raw.title === 'string' ? raw.title : '', ...(raw.type === 'row' && typeof raw.base === 'string' ? { base: raw.base } : {}) }]
      : [],
  );
  return links.length > 0 ? links : undefined;
}

const RECURRENCE_TYPES: readonly RecurrenceType[] = ['daily', 'weekly', 'monthly', 'yearly'];

function readRecurrence(value: unknown): RecurrencePattern | undefined {
  if (!isRecord(value)) return undefined;
  const type = RECURRENCE_TYPES.find((t) => t === value.type);
  if (!type) return undefined;
  const pattern: RecurrencePattern = {
    type,
    interval: typeof value.interval === 'number' && value.interval >= 1 ? value.interval : 1,
    endType: value.endType === 'date' || value.endType === 'count' ? value.endType : 'never',
    anchorDate: typeof value.anchorDate === 'string' ? value.anchorDate : '',
  };
  if (Array.isArray(value.weekDays)) pattern.weekDays = value.weekDays.filter((d): d is number => typeof d === 'number');
  if (value.monthlyType === 'dayOfMonth' || value.monthlyType === 'dayOfWeek') pattern.monthlyType = value.monthlyType;
  if (typeof value.endDate === 'string' && value.endDate) pattern.endDate = value.endDate;
  if (typeof value.endCount === 'number') pattern.endCount = value.endCount;
  if (typeof value.completedCount === 'number') pattern.completedCount = value.completedCount;
  return pattern;
}

const text = (value: string | undefined): string | undefined => (value ? value : undefined);

/** A task from a record: empty strings and nulls become absent fields. */
export function taskFromRecord(record: TaskRecord): Task {
  const task: Task = { id: record.id, list: record.list, title: record.title, completed: record.completed === true };
  if (record.workspace) task.workspace = record.workspace;
  if (text(record.description)) task.description = record.description;
  if (text(record.dueDate)) task.dueDate = record.dueDate;
  if (task.dueDate && Number.isInteger(record.dueTime) && record.dueTime !== undefined && record.dueTime !== null && record.dueTime >= 0 && record.dueTime < 1440) task.dueTime = record.dueTime;
  if (Number.isInteger(record.durationMinutes) && record.durationMinutes !== undefined && record.durationMinutes > 0) task.durationMinutes = record.durationMinutes;
  if (record.priority === 'Low' || record.priority === 'Medium' || record.priority === 'High') task.priority = record.priority;
  if (text(record.sectionId)) task.sectionId = record.sectionId;
  if (text(record.completedAt)) task.completedAt = record.completedAt;
  const subtasks = readSubtasks(record.subtasks);
  if (subtasks) task.subtasks = subtasks;
  const recurrence = readRecurrence(record.recurrence);
  if (recurrence) task.recurrence = recurrence;
  if (record.copySubtasksOnRecur !== undefined) task.copySubtasksOnRecur = record.copySubtasksOnRecur;
  if (text(record.tag)) task.tag = record.tag;
  const linked = readLinkedItems(record.linkedItems);
  if (linked) task.linkedItems = linked;
  if (text(record.assignee)) task.assignee = record.assignee;
  if (typeof record.order === 'number') task.order = record.order;
  if (record.created) task.created = record.created;
  if (record.updated) task.updated = record.updated;
  return task;
}

/**
 * The record fields for a change. A field that is set to `undefined` is sent as its empty value, so the server clears it
 * too (leaving it out would keep the old value).
 */
export function recordUpdates(updates: Partial<Task>): Partial<TaskRecord> {
  const out: Partial<TaskRecord> = {};
  const has = <K extends keyof Task>(key: K) => Object.prototype.hasOwnProperty.call(updates, key);
  if (has('list') && updates.list !== undefined) out.list = updates.list;
  if (has('title') && updates.title !== undefined) out.title = updates.title;
  if (has('completed') && updates.completed !== undefined) out.completed = updates.completed;
  if (has('description')) out.description = updates.description ?? '';
  if (has('dueDate')) out.dueDate = updates.dueDate ?? '';
  if (has('dueTime')) out.dueTime = updates.dueTime ?? null;
  if (has('durationMinutes')) out.durationMinutes = updates.durationMinutes ?? 0;
  if (has('priority')) out.priority = updates.priority ?? '';
  if (has('sectionId')) out.sectionId = updates.sectionId ?? '';
  if (has('completedAt')) out.completedAt = updates.completedAt ?? '';
  if (has('tag')) out.tag = updates.tag ?? '';
  if (has('subtasks')) out.subtasks = updates.subtasks ?? [];
  if (has('recurrence')) out.recurrence = updates.recurrence ?? null;
  if (has('copySubtasksOnRecur')) out.copySubtasksOnRecur = updates.copySubtasksOnRecur ?? false;
  if (has('linkedItems')) out.linkedItems = updates.linkedItems ?? [];
  if (has('assignee')) out.assignee = updates.assignee ?? '';
  if (has('order')) out.order = updates.order ?? 0;
  return out;
}
