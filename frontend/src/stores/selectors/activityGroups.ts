/**
 * @file activityGroups.ts
 * @description Folds the workspace activity feed into bursts for the Activity view: neighbouring entries by the same person doing the same kind of thing (adding, moving, deleting, restoring, uploading, uploading new versions) within ten minutes, and under the same folder where the entry names one, become one group ("You added 3 pages"). Each group carries a merged entry for the sentence, up to four things to show as thumbnails, and an undo plan when every entry is one item the client can put back.
 *
 * The server already combines events under one folder within a minute (those rows have a count above 1 and name the folder, not the items), so only single-item groups can be undone: a combined row does not say which items it covers. Pure, so it is tested without a browser.
 * Used by: the Activity view.
 */
import type { ActivityAction, ActivityEntry } from '@/api/homeApi';

/** The kinds of entry that make a burst. Renames, edits, shares and task rows stay as they are. */
const BURST_ACTIONS: ReadonlySet<ActivityAction> = new Set(['created', 'uploaded', 'versioned', 'moved', 'deleted', 'restored']);
/** The longest gap between neighbouring entries of one burst. */
export const BURST_WINDOW_MS = 10 * 60 * 1000;
const MAX_THUMBS = 4;
const MAX_NAMES = 3;

export interface ActivityThumb {
  key: string;
  name: string;
  type: string;
  /** The item behind a single entry, when the entry is about one item. */
  itemId: string;
}

/** What Undo does: the items to move to the trash (for adds) or to bring back (for deletes). */
export interface UndoPlan {
  kind: 'trash' | 'restore';
  ids: string[];
}

export interface ActivityGroup {
  /** The id of the newest entry. */
  id: string;
  actor: string;
  actorName: string;
  action: ActivityAction;
  /** Newest first. */
  entries: ActivityEntry[];
  /** The newest entry's time. */
  created: string;
  /** How many items the group touched. */
  count: number;
  /** One entry for `describeActivity`: the first entry with the group's count, names and common type. */
  merged: ActivityEntry;
  thumbs: ActivityThumb[];
  undo: UndoPlan | null;
}

const timeOf = (created: string): number => Date.parse(created.replace(' ', 'T'));
const countOf = (entry: ActivityEntry): number => entry.data?.count ?? 1;

function canJoin(group: ActivityGroup, entry: ActivityEntry): boolean {
  if (!BURST_ACTIONS.has(entry.action) || group.action !== entry.action || group.actor !== entry.actor) return false;
  const oldest = group.entries.at(-1);
  if (!oldest) return false;
  const gap = timeOf(oldest.created) - timeOf(entry.created);
  if (!Number.isFinite(gap) || gap > BURST_WINDOW_MS) return false;
  const parentA = oldest.data?.parent;
  const parentB = entry.data?.parent;
  return parentA === undefined || parentB === undefined || parentA === parentB;
}

function thumbsOf(entries: readonly ActivityEntry[]): ActivityThumb[] {
  const thumbs: ActivityThumb[] = [];
  // Oldest first, so a burst reads in the order things happened.
  for (const entry of [...entries].reverse()) {
    const single = countOf(entry) === 1;
    const names = entry.data?.names?.length ? entry.data.names : entry.data?.name ? [entry.data.name] : [];
    names.forEach((name, index) => {
      if (thumbs.length < MAX_THUMBS) thumbs.push({ key: `${entry.id}-${index}`, name, type: entry.data?.type ?? '', itemId: single && entry.item !== '' ? entry.item : '' });
    });
  }
  return thumbs;
}

/** What happened to each item last (the feed is newest first), so an Undo is offered only while it still applies: not for a delete that was restored since, nor for an add that was trashed since. */
type LastState = ReadonlyMap<string, ActivityAction>;

function lastStates(entries: readonly ActivityEntry[]): LastState {
  const last = new Map<string, ActivityAction>();
  for (const entry of entries) {
    if (entry.item !== '' && (entry.action === 'created' || entry.action === 'deleted' || entry.action === 'restored') && !last.has(entry.item)) last.set(entry.item, entry.action);
  }
  return last;
}

function undoOf(action: ActivityAction, entries: readonly ActivityEntry[], last: LastState): UndoPlan | null {
  if (action !== 'created' && action !== 'deleted') return null;
  if (!entries.every((entry) => countOf(entry) === 1 && entry.item !== '')) return null;
  const stillApplies = (item: string) => (action === 'deleted' ? last.get(item) === 'deleted' : last.get(item) !== 'deleted');
  if (!entries.every((entry) => stillApplies(entry.item))) return null;
  return { kind: action === 'created' ? 'trash' : 'restore', ids: entries.map((entry) => entry.item) };
}

function finish(entries: ActivityEntry[], last: LastState): ActivityGroup {
  const newest = entries[0] as ActivityEntry;
  const count = entries.reduce((sum, entry) => sum + countOf(entry), 0);
  const names: string[] = [];
  for (const entry of [...entries].reverse()) for (const name of entry.data?.names ?? (entry.data?.name ? [entry.data.name] : [])) if (names.length < MAX_NAMES && !names.includes(name)) names.push(name);
  const types = new Set(entries.map((entry) => entry.data?.type ?? ''));
  const merged: ActivityEntry = { ...newest, data: newest.data ? { ...newest.data, count, names, type: types.size === 1 ? (newest.data.type ?? '') : '' } : null };
  return { id: newest.id, actor: newest.actor, actorName: newest.actorName, action: newest.action, entries, created: newest.created, count, merged, thumbs: thumbsOf(entries), undo: undoOf(newest.action, entries, last) };
}

/** The feed (newest first) as groups, in the same order. */
export function groupActivity(entries: readonly ActivityEntry[]): ActivityGroup[] {
  const runs: ActivityEntry[][] = [];
  let current: ActivityGroup | null = null;
  for (const entry of entries) {
    if (current && canJoin(current, entry)) {
      current.entries.push(entry);
      continue;
    }
    const run = [entry];
    runs.push(run);
    // A scratch group over the live run: `canJoin` reads its actor, action and oldest entry.
    current = { id: entry.id, actor: entry.actor, actorName: entry.actorName, action: entry.action, entries: run, created: entry.created, count: 0, merged: entry, thumbs: [], undo: null };
  }
  const last = lastStates(entries);
  return runs.map((run) => finish(run, last));
}
