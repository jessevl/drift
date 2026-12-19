/**
 * @file activityText.ts
 * @description Words for an activity entry: what the person did ("renamed Plan.dpage to Budget.dpage", "added 12 photos"), shared by Home's Activity section and the side panel's Activity tab.
 * Based on docs/api/home.md (the `data` of an activity row)
 *
 * A combined entry (count above 1) names its action in the plural and the kind of what it touched; the first names stay for the title.
 * Used by: Home, the Activity tab.
 */
import { withoutNativeExtension } from '@/items/registry';
import type { ActivityEntry, TaskActivityAction } from '@/api/homeApi';
import { formatDate } from '@/lib/dateUtils';
import { describeRestoredVersion } from './versionWords';

const PLURAL: Record<string, string> = { file: 'files', page: 'pages', tasks: 'task lists', whiteboard: 'whiteboards', folder: 'folders' };
const SINGULAR: Record<string, string> = { file: 'file', page: 'page', tasks: 'task list', whiteboard: 'whiteboard', folder: 'folder' };

/** "12 pages", "1 file", or "12 items" when the burst mixed kinds. */
function counted(count: number, type: string): string {
  if (type === '') return `${count} ${count === 1 ? 'item' : 'items'}`;
  return `${count} ${(count === 1 ? SINGULAR[type] : PLURAL[type]) ?? 'items'}`;
}

/** A due value as people read it: "2026-12-18" is "Fri 18 Dec", "2026-12-18 14:30" is "Fri 18 Dec, 14:30". */
function dueWords(to: string): string {
  const [day = '', time] = to.split(' ');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return to;
  return `${formatDate(day, 'ddd D MMM')}${time ? `, ${time}` : ''}`;
}

/** Changes that read as a bare verb before the title ("added, completed and reopened “Milk”"). */
const PLAIN: Partial<Record<TaskActivityAction, string>> = { task_created: 'added', task_completed: 'completed', task_reopened: 'reopened', task_deleted: 'deleted' };

/** A change that carries a value, as the first words of the row (with the title) or as a short phrase after it. `to` is undefined when an older row did not keep it. */
function valued(step: TaskActivityAction, to: string | undefined, title: string | null): string {
  const it = title ?? '';
  switch (step) {
    case 'task_due':
      if (to === undefined) return title ? `changed the due date of ${it}` : 'changed the due date';
      if (to === '') return title ? `cleared the due date of ${it}` : 'cleared the due date';
      return title ? `set ${it} due ${dueWords(to)}` : `set due ${dueWords(to)}`;
    case 'task_moved':
      return `moved${title ? ` ${it}` : ''}${to ? ` to ${to}` : ''}`;
    case 'task_priority':
      if (to === undefined) return title ? `changed the priority of ${it}` : 'changed the priority';
      if (to === '') return title ? `cleared the priority of ${it}` : 'cleared the priority';
      return title ? `set the priority of ${it} to ${to.toLowerCase()}` : `set the priority to ${to.toLowerCase()}`;
    case 'task_assigned':
      if (to === undefined) return title ? `changed who ${it} is for` : 'changed who it is for';
      return to ? `assigned${title ? ` ${it}` : ''} to ${to}` : `unassigned${title ? ` ${it}` : ''}`;
    default:
      return `${PLAIN[step] ?? 'changed'}${title ? ` ${it}` : ''}`;
  }
}

/** "a", "a and b", "a, b and c". */
function joined(words: readonly string[]): string {
  return words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** At most this many changes are named after the first words of a row; the rest are counted. */
const NAMED_AFTER = 2;

/**
 * The sentence for a task row: "completed “Milk” in Groceries". A row that merged several changes (`steps`, in order) names them:
 * the bare verbs that come first lead ("added, completed and reopened “Milk”"), the rest follow ("…, then set due Fri 18 Dec and
 * assigned to Sam"), two at most and the others counted. `tos` keeps each change's value (section, due date, assignee, priority); `to` is the last one.
 */
function describeTask(entry: Pick<ActivityEntry, 'action' | 'data'>, where: string): string {
  const data = entry.data;
  const title = `“${data?.title ?? 'a task'}”`;
  const inList = where === '' ? '' : ` in ${where}`;
  const action = entry.action as TaskActivityAction;
  // The row's steps end with its action; a row that does not say so is read as that one change.
  const steps: readonly TaskActivityAction[] = data?.steps && data.steps[data.steps.length - 1] === action ? data.steps : [action];
  const valueOf = (step: TaskActivityAction): string | undefined => data?.tos?.[step] ?? (step === action ? (data?.to ?? '') : undefined);
  if (steps.length === 1) {
    if (action === 'task_created') return `added the task ${title}${inList}`;
    return `${valued(action, valueOf(action), title)}${inList}`;
  }
  let lead = 0;
  while (lead < steps.length && PLAIN[steps[lead] as TaskActivityAction] !== undefined) lead++;
  const head = lead > 0 ? `${joined(steps.slice(0, lead).map((step) => PLAIN[step] ?? ''))} ${title}` : valued(steps[0] as TaskActivityAction, valueOf(steps[0] as TaskActivityAction), title);
  const rest = steps.slice(Math.max(lead, 1)).map((step) => valued(step, valueOf(step), null));
  if (rest.length === 0) return `${head}${inList}`;
  const named = rest.length > NAMED_AFTER ? [...rest.slice(0, NAMED_AFTER), `${rest.length - NAMED_AFTER} more ${rest.length - NAMED_AFTER === 1 ? 'change' : 'changes'}`] : rest;
  return `${head}${inList}, then ${joined(named)}`;
}

/** The sentence after the person's name: "renamed Plan.dpage to Budget.dpage". `where` names the folder a burst went into, when known. */
export function describeActivity(entry: Pick<ActivityEntry, 'action' | 'data'>, shownWhere = ''): string {
  const where = withoutNativeExtension(shownWhere);
  if (entry.action.startsWith('task_')) return describeTask(entry, where);
  const data = entry.data;
  const name = data?.name ? withoutNativeExtension(data.name) : 'an item';
  const count = data?.count ?? 1;
  const into = where === '' ? '' : ` ${entry.action === 'created' ? 'to' : 'in'} ${where}`;
  // Restores of one page to earlier versions, which an older server combined into a burst of "pages", are one restore.
  if (entry.action === 'restored' && data?.version && count > 1 && (data.names ?? []).every((each) => each === data.name)) return `restored an earlier version of ${name}`;
  if (count > 1) {
    const what = counted(count, data?.type ?? '');
    switch (entry.action) {
      case 'created':
        return `added ${what}${into}`;
      case 'moved':
        return `moved ${what}${data?.to ? ` to ${withoutNativeExtension(data.to)}` : ''}`;
      case 'versioned':
        return `uploaded new versions of ${what}${into}`;
      case 'deleted':
        return `deleted ${what}${into}`;
      case 'restored':
        return `restored ${what}${into}`;
      case 'link_opened':
        return `opened the link to ${name} ${count} times`;
      case 'downloaded_via_link':
        return `downloaded ${name} through a link ${count} times`;
      case 'file_request_received':
        return `sent ${what} to a file request${into}`;
      default:
        return `${entry.action} ${what}${into}`;
    }
  }
  switch (entry.action) {
    case 'created':
      return `created ${name}`;
    case 'renamed':
      return data?.from ? `renamed ${withoutNativeExtension(data.from)} to ${name}` : `renamed ${name}`;
    case 'moved':
      return data?.to ? `moved ${name} to ${withoutNativeExtension(data.to)}` : `moved ${name}`;
    case 'deleted':
      return `moved ${name} to the trash`;
    case 'restored':
      return data?.version ? `restored ${name} to ${describeRestoredVersion(data.version)}` : `restored ${name}`;
    case 'edited':
      return `edited ${name}`;
    case 'uploaded':
      return `uploaded ${name}`;
    case 'versioned':
      return `uploaded a new version of ${name}`;
    case 'shared':
      return `shared ${name}`;
    case 'downloaded_via_link':
      return `downloaded ${name} through a link`;
    case 'link_opened':
      return `opened the link to ${name}`;
    case 'file_request_received':
      return `sent ${name} to a file request`;
    default:
      return describeTask(entry, where);
  }
}
