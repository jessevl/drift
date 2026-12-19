/**
 * @file adapter.ts
 * @description Offline-first operations for the stores and views: each call writes to IndexedDB at once, queues the change for
 * the server and returns without waiting for the network.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncAdapter.ts
 *
 * Instead of `await itemsApi.createItem(data)`, call `offlineCreateItem(data)`. An update of an
 * item that is not in the local sync set is an error.
 * Used by: the stores and views.
 */
import { markLocalOnly } from '@/lib/serverKnown';
import { generateId, getCurrentUserId } from '@/api';
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';
import type { ItemType } from '@/generated/itemTypes';
import { withExtension } from '@/items/registry';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { syncEngine, type CopyHandle } from './engine';
import { getLocalItem, getLocalItems, getLocalTask, getLocalTasks } from './offlineDb';
import { stripItemMetadata, stripTaskMetadata } from './engine/utils';

function currentWorkspaceId(): string {
  const id = useWorkspaceStore.getState().currentWorkspaceId;
  if (!id) throw new Error('[adapter] No workspace is selected. Sign in and choose a workspace first.');
  return id;
}

/** What a caller says about a new item. */
export interface NewItemInput {
  type: ItemType;
  name: string;
  /** A folder id, or '' (the default) for the workspace root. */
  parent?: string;
  /** The document of a native item, as a value (it is stored as JSON). */
  doc?: unknown;
  order?: number;
  icon?: string;
  color?: string;
  tags?: string[] | null;
  viewSettings?: unknown;
  /** Use this id instead of a generated one. */
  id?: string;
}

async function pathOf(parent: string): Promise<string> {
  if (parent === '') return '/';
  const folder = await getLocalItem(parent);
  return folder ? `${folder.path}${parent}/` : `/${parent}/`;
}

/** Creates an item locally and queues it. The server may adjust the name (clash suffix); the stores hear about it. */
export async function offlineCreateItem(input: NewItemInput): Promise<Item> {
  const workspace = currentWorkspaceId();
  const now = new Date().toISOString();
  const parent = input.parent ?? '';
  const user = getCurrentUserId() ?? '';

  const item: Item = {
    id: input.id ?? generateId(),
    workspace,
    created: now,
    updated: now,
    createdBy: user,
    updatedBy: user,
    lastEditedBy: user,
    type: input.type,
    parent,
    name: withExtension(input.name, input.type),
    path: await pathOf(parent),
    order: input.order ?? 0,
    icon: input.icon ?? '',
    color: input.color ?? '',
    cover: null,
    tags: input.tags ?? null,
    excerpt: '',
    index: '',
    size: 0,
    mime: '',
    currentVersion: '',
    meta: null,
    takenAt: '',
    thumbHash: '',
    thumbs: null,
    url: '',
    nativeCount: 0,
    lazyCount: 0,
    childCount: 0,
    deleted: '',
    hidden: false,
    system: '',
    dailyNoteDate: '',
    viewSettings: input.viewSettings ?? null,
  };
  const doc = input.doc === undefined ? undefined : JSON.stringify(input.doc);
  // Until the server confirms it, requests about this item would only answer 404.
  markLocalOnly(item.id);
  const stored = await syncEngine.recordItemChange('create', item, { doc });
  return stripItemMetadata(stored);
}

/** The fields of an item a caller may change. A document goes in `doc`. */
export type ItemUpdates = Partial<Pick<Item, 'name' | 'icon' | 'color' | 'cover' | 'tags' | 'order' | 'viewSettings'>> & { doc?: unknown };

/** Updates an item locally and queues the push. A page's `doc` merges block by block with other devices' edits. */
export async function offlineUpdateItem(id: string, updates: ItemUpdates): Promise<void> {
  const workspace = currentWorkspaceId();
  const { doc, ...fields } = updates;
  const changedFields = Object.keys(fields);
  await syncEngine.recordItemChange('update', { id, workspace, ...fields }, {
    changedFields,
    doc: doc === undefined ? undefined : JSON.stringify(doc),
  });
}

/** Moves items into a folder (`'root'` for the workspace root). */
export async function offlineMoveItems(ids: string[], target: string): Promise<void> {
  await syncEngine.moveItems(currentWorkspaceId(), ids, target);
}

/** `rows` are the caller's rows of the items (listings hold files and folders the device does not keep). */
export function offlineCopyItems(ids: string[], target: string, rows: readonly Item[] = [], listedNames: readonly string[] = []): Promise<CopyHandle> {
  return syncEngine.copyItems(currentWorkspaceId(), ids, target, rows, listedNames);
}

/** Undoes a copy: drops it when it was not sent, else trashes the copies the server made. Resolves with the ids that went. */
export function offlineUndoCopy(copy: CopyHandle): Promise<string[]> {
  return syncEngine.undoCopy(currentWorkspaceId(), copy);
}

export async function offlineTrashItem(id: string): Promise<void> {
  await syncEngine.trashItem(currentWorkspaceId(), id);
}

/** `row` is the trash list's row of the item, which shows it back at once when the device does not keep it. */
export async function offlineRestoreItem(id: string, row?: Item): Promise<void> {
  await syncEngine.restoreItem(currentWorkspaceId(), id, row);
}

/**
 * Moves pages under another page, which becomes a page folder if it is not one yet. One queued operation: the server
 * promotes and moves in a single transaction, so a refused move leaves no empty page folder.
 */
export async function offlineMovePagesOnto(ids: string[], pageId: string): Promise<void> {
  await syncEngine.nestItems(currentWorkspaceId(), pageId, ids, generateId());
}

/**
 * Adds a page under another: inside the page's folder when the page is the index of a page folder, otherwise the
 * page is promoted first and the new page goes into the new folder. Both steps are local at once and replay in order.
 */
export async function offlineAddSubpage(pageId: string, name: string): Promise<Item> {
  return offlineCreateItem({ type: 'page', name, parent: await offlineEnsurePageFolder(pageId) });
}

/** The page folder of a page, made by promoting the page when it has none yet. Returns the folder's id. */
export async function offlineEnsurePageFolder(pageId: string): Promise<string> {
  const page = await getLocalItem(pageId);
  if (!page) throw new Error('[adapter] The page is not on this device');
  const parent = page.parent ? await getLocalItem(page.parent) : undefined;
  if (parent && parent.index === pageId) return parent.id;
  const folderId = generateId();
  await syncEngine.promoteItem(currentWorkspaceId(), pageId, folderId);
  return folderId;
}

/** Demotes a page folder that holds only its index. `folderId` is the folder. */
export async function offlineDemoteItem(folderId: string): Promise<void> {
  await syncEngine.demoteItem(currentWorkspaceId(), folderId);
}

// ============================================================================
// Tasks
// ============================================================================

export type NewTaskInput = Partial<Omit<TaskRecord, 'id' | 'workspace' | 'list' | 'title'>> & { title: string; list: string; id?: string };

export async function offlineCreateTask(input: NewTaskInput): Promise<TaskRecord> {
  const workspace = currentWorkspaceId();
  const now = new Date().toISOString();
  const task: TaskRecord = {
    ...input,
    id: input.id ?? generateId(),
    workspace,
    completed: input.completed ?? false,
    completedAt: input.completed ? now : input.completedAt,
  };
  await syncEngine.recordTaskChange('create', task);
  return task;
}

export async function offlineUpdateTask(id: string, updates: Partial<Omit<TaskRecord, 'id' | 'workspace'>>): Promise<void> {
  const existing = await getLocalTask(id);
  if (!existing) throw new Error(`[adapter] Task ${id} is not in the local sync set`);
  // Only the changed fields go in: the engine merges them onto the stored task inside its exclusive section. Merging here,
  // on a copy read outside it, let two quick updates (complete, then drop the recurrence) overwrite each other.
  await syncEngine.recordTaskChange('update', { id, workspace: existing.workspace, ...updates }, Object.keys(updates));
}

export async function offlineDeleteTask(id: string): Promise<void> {
  const existing = await getLocalTask(id);
  if (!existing) throw new Error(`[adapter] Task ${id} is not in the local sync set`);
  await syncEngine.recordTaskChange('delete', stripTaskMetadata(existing));
}

// ============================================================================
// Reads
// ============================================================================

/** The items of the current workspace on the device (for hydrating the stores while offline). */
export async function loadOfflineItems(): Promise<Item[]> {
  return (await getLocalItems(currentWorkspaceId())).map(stripItemMetadata);
}

/** The tasks of the current workspace on the device. */
export async function loadOfflineTasks(): Promise<TaskRecord[]> {
  return (await getLocalTasks(currentWorkspaceId())).map(stripTaskMetadata);
}
