/**
 * @file omnibox.ts
 * @description Reads what was typed into Home's one field: a line that starts with a type word ("task Call plumber fri #renovation !high", "page Meeting notes", "board Kitchen", "base Budget", "folder Receipts") is a creation, shown as chips (type, date, tag, priority) before ↵ makes it; anything else is a search. Pure, so the phrases are tested.
 *
 * A task line is read by the tasks feature's quick-add parser, which the route hands in (`parseTask`), so Home does not import another feature.
 * Used by: HomeOmnibox.
 */
import dayjs from 'dayjs';
import { formatDuration, formatMinutes } from '@/lib/taskTime';

export type OmniType = 'task' | 'page' | 'board' | 'base' | 'folder';

/** What the task parser returns: the fields of a quick-add line that Home creates a task with. */
export interface ParsedTask {
  title: string;
  dueDate?: string;
  /** Minutes after midnight, when the line names a time. */
  dueTime?: number;
  durationMinutes?: number;
  priority?: 'Low' | 'Medium' | 'High';
  tags: string[];
  list?: string;
}

export type OmniChipKind = 'type' | 'date' | 'time' | 'tag' | 'priority';

export interface OmniChip {
  kind: OmniChipKind;
  label: string;
}

export type Omnibox = { mode: 'search'; query: string } | { mode: 'create'; type: OmniType; title: string; task?: ParsedTask; chips: OmniChip[] };

export interface OmniContext {
  parseTask: (text: string) => ParsedTask;
  /** The name of a task list by id, for the "Task in <list>" chip. */
  listName: (id: string) => string | undefined;
  /** Today, so the date chip can say "Today" and "Tomorrow". */
  today?: string;
}

const WORDS: Record<string, OmniType> = { task: 'task', todo: 'task', page: 'page', note: 'page', board: 'board', whiteboard: 'board', base: 'base', folder: 'folder' };
/** Where each kind lands, as the chip says it. */
const LANDS_IN: Record<OmniType, string> = { task: 'Inbox', page: 'Pages', board: 'Whiteboards', base: 'Bases', folder: 'Drive' };
const LABELS: Record<OmniType, string> = { task: 'Task', page: 'Page', board: 'Whiteboard', base: 'Base', folder: 'Folder' };

/** "Today", "Tomorrow" or "Fri 23 Oct" for a due date. */
export function dateChipLabel(iso: string, today: string = dayjs().format('YYYY-MM-DD')): string {
  if (iso === today) return 'Today';
  if (iso === dayjs(today).add(1, 'day').format('YYYY-MM-DD')) return 'Tomorrow';
  return dayjs(iso).format('ddd D MMM');
}

/** What follows the type word of a line that starts a task ("task Call plumber fri" gives "Call plumber fri"), else null. */
export function taskLineRest(input: string): string | null {
  const match = /^(?:new\s+)?([a-z]+)\s+(\S[\s\S]*)$/i.exec(input.trim());
  const type = match?.[1] ? WORDS[match[1].toLowerCase()] : undefined;
  return type === 'task' ? (match?.[2]?.trim() ?? null) : null;
}

export function parseOmnibox(input: string, context: OmniContext): Omnibox {
  const text = input.trim();
  const match = /^(?:new\s+)?([a-z]+)\s+(\S[\s\S]*)$/i.exec(text);
  const type = match?.[1] ? WORDS[match[1].toLowerCase()] : undefined;
  const rest = match?.[2]?.trim() ?? '';
  if (!type || rest === '') return { mode: 'search', query: text };

  if (type !== 'task') {
    return { mode: 'create', type, title: rest, chips: [{ kind: 'type', label: `${LABELS[type]} in ${LANDS_IN[type]}` }] };
  }
  const task = context.parseTask(rest);
  const chips: OmniChip[] = [{ kind: 'type', label: `Task in ${(task.list ? context.listName(task.list) : undefined) ?? LANDS_IN.task}` }];
  if (task.dueDate) chips.push({ kind: 'date', label: dateChipLabel(task.dueDate, context.today) });
  if (task.dueTime !== undefined || task.durationMinutes !== undefined) {
    const parts = [task.dueTime === undefined ? '' : formatMinutes(task.dueTime), task.durationMinutes === undefined ? '' : formatDuration(task.durationMinutes)];
    chips.push({ kind: 'time', label: parts.filter(Boolean).join(' · ') });
  }
  for (const tag of task.tags) chips.push({ kind: 'tag', label: tag });
  if (task.priority) chips.push({ kind: 'priority', label: task.priority });
  return { mode: 'create', type, title: task.title, task, chips };
}
