/**
 * @file homeApi.ts
 * @description Typed calls for what Home and the side panel show: the Recent and Starred lists, "Jump back in" suggestions, an item's backlinks and activity, the workspace feed, and the trash listing with original locations.
 * Based on docs/api/home.md
 *
 * Every list is a server query, because the items in it (files, folders without documents) are mostly not in the sync set.
 * Used by: the home store, the Recent, Starred and Trash views, the side panel's Info and Activity tabs.
 */
import type { Item } from '@/items/types';
import { toItem } from './itemsApi';
import { pb } from './client';

/** An item in a Recent or Starred list. */
export interface ListedItem {
  item: Item;
  /** When the user last opened it, or ''. */
  lastOpened: string;
  /** The folder path it lives in ("" for the workspace root). */
  location: string;
}

type Raw = Record<string, unknown>;

function toListed(raw: Raw): ListedItem {
  const { lastOpened, location, ...rest } = raw;
  return { item: toItem(rest), lastOpened: typeof lastOpened === 'string' ? lastOpened : '', location: typeof location === 'string' ? location : '' };
}

export type MeList = 'recent' | 'starred';

export async function fetchMeList(list: MeList, workspace: string, limit = 50): Promise<ListedItem[]> {
  const response = await pb.send<{ items: Raw[] }>(`/api/me/${list}`, { query: { workspace, limit } });
  return response.items.map(toListed);
}

/** Why Home suggests an item. `shared_by` joins when sharing exists. */
export type SuggestionReason = 'due_today' | 'added_by' | 'edited_by' | 'you_edited' | 'you_opened';

export interface Suggestion {
  item: Item;
  reason: SuggestionReason;
  /** The time the reason is about (ISO date for due_today). */
  at: string;
  actor: string;
  actorName: string;
  /** Tasks due today (due_today). */
  count: number;
}

export async function fetchSuggested(workspace: string, today: string, limit = 5): Promise<Suggestion[]> {
  const response = await pb.send<{ items: Array<{ item: Raw; reason: SuggestionReason; at: string; actor?: string; actorName?: string; count?: number }> }>('/api/me/suggested', {
    query: { workspace, today, limit },
  });
  return response.items.map((s) => ({ item: toItem(s.item), reason: s.reason, at: s.at, actor: s.actor ?? '', actorName: s.actorName ?? '', count: s.count ?? 0 }));
}

/** The user's state after a change. */
export interface ItemStateResult {
  item: string;
  starred: boolean;
  lastOpened: string;
}

/** Sets a flag, or records that the user just opened the item. */
export async function postItemState(id: string, body: { starred?: boolean; offline?: boolean; opened?: true }): Promise<ItemStateResult> {
  return pb.send<ItemStateResult>(`/api/items/${id}/state`, { method: 'POST', body });
}

/** The live items whose documents link to or embed the item; `except` leaves out one item's own links. */
export async function fetchBacklinks(id: string, except?: string): Promise<Item[]> {
  const response = await pb.send<{ items: Raw[] }>(`/api/items/${id}/backlinks`, except ? { query: { except } } : {});
  return response.items.map(toItem);
}

/** The live items whose documents mention the task with an `@` link. */
export async function fetchTaskBacklinks(id: string): Promise<Item[]> {
  const response = await pb.send<{ items: Raw[] }>(`/api/tasks/${id}/backlinks`, {});
  return response.items.map(toItem);
}

/** What people did to a task; the row belongs to the task's list. */
export type TaskActivityAction = 'task_created' | 'task_completed' | 'task_reopened' | 'task_moved' | 'task_due' | 'task_assigned' | 'task_priority' | 'task_deleted';

export type ActivityAction = 'created' | 'renamed' | 'moved' | 'deleted' | 'restored' | 'uploaded' | 'versioned' | 'shared' | 'downloaded_via_link' | 'link_opened' | 'file_request_received' | 'edited' | TaskActivityAction;

export interface ActivityData {
  /** Item rows carry these; task rows do not. */
  name?: string;
  type?: string;
  parent?: string;
  count: number;
  names?: string[];
  to?: string;
  from?: string;
  /** The name an anonymous sender gave (file requests). */
  by?: string;
  /** Task rows: the task, its title, its list's name and the kinds of change merged into the row. */
  task?: string;
  title?: string;
  list?: string;
  steps?: TaskActivityAction[];
  /** Task rows: the value each kind of change last set (section or list name, due date, assignee name); `to` is the latest change's. */
  tos?: Partial<Record<TaskActivityAction, string>>;
  last?: string;
  /** Editing sessions: how many saves the session had. */
  edits?: number;
  /** A restore: the label or the time of the version it went back to. */
  version?: string;
}

export interface ActivityEntry {
  id: string;
  item: string;
  actor: string;
  actorName: string;
  action: ActivityAction;
  data: ActivityData | null;
  created: string;
}

export interface ActivityPage {
  items: ActivityEntry[];
  nextCursor: string | null;
}

/** One page of an item's activity, newest first (50 a page: a busy task list adds rows quickly). `task` keeps only the rows of one task of a task list. */
export async function fetchItemActivity(id: string, cursor?: string, task?: string): Promise<ActivityPage> {
  const query: Record<string, string | number> = { limit: 50 };
  if (cursor) query.cursor = cursor;
  if (task) query.task = task;
  return pb.send<ActivityPage>(`/api/items/${id}/activity`, { query });
}

/** Narrows the workspace feed: what was done and by whom. */
export interface ActivityFilters {
  actions?: ActivityAction[];
  actors?: string[];
}

export async function fetchWorkspaceActivity(workspace: string, limit = 30, cursor?: string, filters: ActivityFilters = {}): Promise<ActivityPage> {
  const query: Record<string, string | number> = { limit };
  if (cursor) query.cursor = cursor;
  if (filters.actions?.length) query.action = filters.actions.join(',');
  if (filters.actors?.length) query.actor = filters.actors.join(',');
  return pb.send<ActivityPage>(`/api/workspaces/${workspace}/activity`, { query });
}

/** A root of the trash with where it came from and who deleted it. */
export interface TrashEntry {
  item: Item;
  deleted: string;
  location: string;
  locationId: string;
  deletedBy: string;
  deletedByName: string;
}

export interface TrashPage {
  entries: TrashEntry[];
  nextCursor: string | null;
}

/** One page of the trash roots, deleted longest ago first (what expires soonest leads, so the first page is enough). */
export async function fetchTrash(workspace: string, cursor?: string): Promise<TrashPage> {
  const query = cursor ? { workspace, dir: 'asc', cursor } : { workspace, dir: 'asc' };
  const response = await pb.send<{ items: Raw[]; nextCursor: string | null }>('/api/trash', { query });
  const entries = response.items.map((raw) => {
    const { deleted, location, locationId, deletedBy, deletedByName, ...rest } = raw;
    return {
      item: { ...toItem(rest), deleted: String(deleted ?? '') },
      deleted: String(deleted ?? ''),
      location: String(location ?? ''),
      locationId: String(locationId ?? ''),
      deletedBy: String(deletedBy ?? ''),
      deletedByName: String(deletedByName ?? ''),
    };
  });
  return { entries, nextCursor: response.nextCursor ?? null };
}
