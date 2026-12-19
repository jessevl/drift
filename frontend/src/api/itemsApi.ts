/**
 * @file itemsApi.ts
 * @description Typed calls for the item endpoints: record CRUD, sync-set listings, move, copy, promote, demote, trash,
 * restore, children, block and element patches, and the realtime subscriptions the sync engine merges from.
 * Based on planneer@a73f6b2:frontend/src/api/pagesApi.ts
 *
 * Every listing names its `fields` and never asks for `doc`; a document is fetched on its own (`fetchItemDoc`).
 * Documents cross this boundary as JSON strings, which is how the sync engine merges them.
 * Used by: the sync engine, and the stores and views (through `@/api`).
 */
import { FULLY_SYNCED_TYPES, SKELETON_SYNCED_TYPES } from '@/items/registry';
import type { ItemType } from '@/generated/itemTypes';
import type { Item, ViewSettings } from '@/items/types';
import { pb, safeFilter } from './client';
import { trackCopyJob } from './copyJobs';

/** The item fields every listing asks for. `doc`, `docText` and `previewStructured` are left out on purpose. */
export const ITEM_LIST_FIELDS = [
  'id', 'workspace', 'created', 'updated', 'createdBy', 'updatedBy', 'lastEditedBy', 'type', 'parent', 'name', 'path', 'order', 'icon',
  'color', 'cover', 'tags', 'excerpt', 'index', 'size', 'mime', 'currentVersion', 'meta', 'takenAt', 'thumbHash', 'thumbs',
  'url', 'nativeCount', 'lazyCount', 'childCount', 'deleted', 'hidden', 'system', 'dailyNoteDate', 'viewSettings',
].join(',');

/** What a client may send when creating an item. The server fills in and normalises the rest. */
export interface CreateItemInput {
  id?: string;
  workspace: string;
  parent: string;
  name: string;
  type: ItemType;
  doc?: unknown;
  order?: number;
  icon?: string;
  color?: string;
  cover?: unknown;
  tags?: string[] | null;
  viewSettings?: ViewSettings | null;
}

/** The fields an update may change; `parent` changes through `moveItems`. */
export type UpdateItemInput = Partial<Pick<Item, 'name' | 'icon' | 'color' | 'cover' | 'tags' | 'order' | 'viewSettings'>> & {
  doc?: unknown;
};

/** The block patch body of `PATCH /api/items/{id}/patch`. */
export interface PagePatchRequest {
  blocks?: Record<string, unknown>;
  deleted?: string[];
  blockOrders?: Record<string, number>;
  /** The version (the item's `updated`, in ms) the device last saw; the server answers 409 when the item has moved on. */
  base?: number;
}

/** The keyed patch body of `PATCH /api/items/{id}/basedoc`: only the fields and views the sender changed (docs/api/bases.md). */
export interface BaseDocPatchRequest {
  fields?: Record<string, unknown>;
  views?: Record<string, unknown>;
  deletedViews?: string[];
  fieldOrder?: string[];
  viewOrder?: string[];
  /** Changed top-level keys other than the maps and the orders (`primaryField`, `autoSeq`, `description`, `layout`, ...). */
  top?: Record<string, unknown>;
  /** The version (the item's `updated`, in ms) the device last saw; the server answers 409 when the item has moved on. */
  base?: number;
}

/** The element patch body of `PATCH /api/items/{id}/elements`. */
export interface ElementsPatchRequest {
  elements?: Record<string, unknown>;
  deleted?: string[];
  appState?: unknown;
  /** Images the board did not have, by file id: `{ id, mimeType, created, asset: 'asset:<sha>' }`. */
  files?: Record<string, unknown>;
  /** The version (the item's `updated`, in ms) the device last saw; the server answers 409 when the item has moved on. */
  base?: number;
}

export type NameConflictMode = 'error' | 'suffix';

/** One page of `GET /api/folders/{id}/children`. */
export interface ChildrenPage {
  items: Item[];
  nextCursor: string | null;
}

export interface ChildrenQuery {
  sort?: 'name' | 'updated' | 'size';
  dir?: 'asc' | 'desc';
  limit?: number;
  cursor?: string;
  types?: ItemType[];
}

const PAGE_SIZE = 200;

/** Removes the fields PocketBase adds to every record. */
export function toItem(record: Record<string, unknown>): Item {
  const item = { ...record };
  delete item.collectionId;
  delete item.collectionName;
  delete item.expand;
  // The structural endpoints (move, copy, promote, demote, restore) answer with the documented item shape, which has no
  // `deleted` and no `viewSettings`: they only return live items, so fill in the live values.
  item.deleted ??= '';
  item.viewSettings ??= null;
  return item as unknown as Item;
}

export function toItems(records: readonly Record<string, unknown>[]): Item[] {
  return records.map(toItem);
}

/** `doc` as the JSON string the sync engine merges; null for an item without one. */
function docToString(doc: unknown): string | null {
  if (doc === null || doc === undefined || doc === '') return null;
  return typeof doc === 'string' ? doc : JSON.stringify(doc);
}

/**
 * The filter for the offline sync set of a workspace: native items always, folders only when their subtree holds
 * native items or no bytes at all (see `inSyncSet`). Files and other folders never match. The folder branch seeks on
 * `(workspace, type)` and filters the counters.
 */
export function syncSetFilter(workspace: string): string {
  const full = FULLY_SYNCED_TYPES.map((t) => safeFilter('type = {:t}', { t })).join(' || ');
  const skeleton = SKELETON_SYNCED_TYPES.map((t) => `(${safeFilter('type = {:t}', { t })} && (nativeCount > 0 || size = 0))`).join(' || ');
  return `${safeFilter('workspace = {:workspace}', { workspace })} && (${[full, skeleton].filter(Boolean).join(' || ')})`;
}

// ============================================================================
// Reads
// ============================================================================

/** Metadata of every live item in the sync set. */
export async function fetchSyncSet(workspace: string): Promise<Item[]> {
  const records = await pb.collection('items').getFullList({
    batch: PAGE_SIZE,
    filter: `${syncSetFilter(workspace)} && deleted = ''`,
    fields: ITEM_LIST_FIELDS,
  });
  return toItems(records);
}

/**
 * Items of the sync set changed at or after a timestamp, trashed ones included so the device can drop them.
 * Inclusive, so an item changed in the same millisecond as the last one seen is not missed; merging twice is harmless.
 */
export async function fetchSyncSetSince(workspace: string, since: string): Promise<Item[]> {
  const records = await pb.collection('items').getFullList({
    batch: PAGE_SIZE,
    filter: `${syncSetFilter(workspace)} && ${safeFilter('updated >= {:since}', { since })}`,
    fields: ITEM_LIST_FIELDS,
  });
  return toItems(records);
}

/** The ids of every live item in the sync set, to purge local copies that no longer exist. */
export async function fetchSyncSetIds(workspace: string): Promise<string[]> {
  const records = await pb.collection('items').getFullList({
    batch: 500,
    filter: `${syncSetFilter(workspace)} && deleted = ''`,
    fields: 'id',
  });
  return records.map((r) => r.id);
}

/** Metadata of the named items; ids the server does not know (or the caller cannot reach) are left out. */
export async function fetchItemsByIds(ids: readonly string[]): Promise<Item[]> {
  const items: Item[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const params = Object.fromEntries(chunk.map((id, n) => [`id${n}`, id]));
    const filter = chunk.map((_, n) => `id = {:id${n}}`).join(' || ');
    items.push(...toItems(await pb.collection('items').getFullList({ batch: 50, filter: safeFilter(filter, params), fields: ITEM_LIST_FIELDS })));
  }
  return items;
}

/** One item's metadata, or null when it does not exist (or is not reachable). */
export async function fetchItem(id: string): Promise<Item | null> {
  try {
    return toItem(await pb.collection('items').getOne(id, { fields: ITEM_LIST_FIELDS }));
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'status' in err && err.status === 404) return null;
    throw err;
  }
}

/** One item with its document as a JSON string (null when the item has no document yet). Null when missing. */
export async function fetchItemDoc(id: string): Promise<{ item: Item; doc: string | null } | null> {
  try {
    const record = await pb.collection('items').getOne(id, { fields: `${ITEM_LIST_FIELDS},doc` });
    const { doc, ...rest } = record;
    return { item: toItem(rest), doc: docToString(doc) };
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'status' in err && err.status === 404) return null;
    throw err;
  }
}

/** The named blocks of a page, fetched after a block patch announcement. Unknown ids are left out. */
export async function fetchBlocks(id: string, blockIds: readonly string[]): Promise<Record<string, unknown>> {
  const blocks: Record<string, unknown> = {};
  for (let i = 0; i < blockIds.length; i += 500) {
    const ids = blockIds.slice(i, i + 500).join(',');
    const response = await pb.send<{ blocks: Record<string, unknown> }>(`/api/items/${id}/blocks`, { query: { ids } });
    Object.assign(blocks, response.blocks);
  }
  return blocks;
}

/** One page of a folder's children. `folder` is a folder id, or `root` together with the workspace. */
export async function fetchChildren(folder: string, workspace: string, query: ChildrenQuery = {}): Promise<ChildrenPage> {
  const params: Record<string, string | number> = {};
  if (folder === 'root') params.workspace = workspace;
  if (query.sort) params.sort = query.sort;
  if (query.dir) params.dir = query.dir;
  if (query.limit) params.limit = query.limit;
  if (query.cursor) params.cursor = query.cursor;
  if (query.types?.length) params.types = query.types.join(',');
  const response = await pb.send<{ items: Record<string, unknown>[]; nextCursor: string | null }>(`/api/folders/${folder}/children`, {
    query: params,
  });
  return { items: toItems(response.items), nextCursor: response.nextCursor };
}

// ============================================================================
// Writes
// ============================================================================

/** Creates an item through the record API. The server may rename it (extension, name clash); use the response. */
export async function createItem(data: CreateItemInput): Promise<Item> {
  return toItem(await pb.collection('items').create(data, { fields: ITEM_LIST_FIELDS }));
}

/** Updates fields of an item through the record API. A taken name is a 409. */
export async function updateItem(id: string, updates: UpdateItemInput): Promise<Item> {
  return toItem(await pb.collection('items').update(id, updates, { fields: ITEM_LIST_FIELDS }));
}

/** Sends a block patch to a page. The response has the derived fields (excerpt, size, updated) but no document. */
export async function patchPage(id: string, patch: PagePatchRequest): Promise<Item> {
  return toItem(await pb.send<Record<string, unknown>>(`/api/items/${id}/patch`, { method: 'PATCH', body: patch }));
}

/**
 * Sets a whiteboard's preview image (a PNG the browser rendered). The server stores it as a blob and points the item's
 * `thumbs.m` at it; the item record update reaches every device through the usual realtime path.
 */
export async function putThumbnail(id: string, png: Blob): Promise<void> {
  const response = await fetch(`${pb.baseURL}/api/items/${encodeURIComponent(id)}/thumbnail`, {
    method: 'PUT',
    headers: { Authorization: pb.authStore.token, 'Content-Type': 'image/png' },
    body: png,
  });
  if (!response.ok) throw new Error(`The thumbnail was refused (${response.status})`);
}

/** Stores a video's scrub strip (a WebP, or a JPEG from a browser without WebP encoding, of `frames` frames side by side) and its length; see docs/api/previews.md. */
export async function putVideoStrip(id: string, strip: Blob, frames: number, duration: number): Promise<void> {
  const response = await fetch(`${pb.baseURL}/api/items/${encodeURIComponent(id)}/thumbnail?strip=${frames}&duration=${duration.toFixed(3)}`, {
    method: 'PUT',
    headers: { Authorization: pb.authStore.token, 'Content-Type': strip.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp' },
    body: strip,
  });
  if (!response.ok) throw new Error(`The strip was refused (${response.status})`);
}

/** What one viewer tells the others about an open item, as the server fans it out (`presence/<itemId>`). */
export interface PresenceMessage {
  /** The sending tab, so a client can skip its own. */
  from: string;
  user: string;
  name: string;
  x: number;
  y: number;
  tool: string;
  /** An optional small object the editor defines (a text cursor, a selection). */
  state: Record<string, unknown> | null;
  /** The tab closed the item. */
  leave: boolean;
}

/** What a client sends: only `from` is required. Positions over five a second are refused (429); the caller drops them. */
export interface PresenceBody {
  from: string;
  x?: number;
  y?: number;
  tool?: string;
  state?: Record<string, unknown> | null;
  leave?: boolean;
}

/** Tells the other viewers of an item that this tab is here, where its pointer is, or that it left. */
export async function sendPresence(id: string, body: PresenceBody): Promise<void> {
  // A leave is sent while the page is going away, so it must outlive the page.
  await pb.send(`/api/items/${encodeURIComponent(id)}/presence`, { method: 'POST', body, keepalive: body.leave === true });
}

/** Subscribes to the people who have one item open. */
export function subscribeToPresence(id: string, callback: (message: PresenceMessage) => void, onReady: () => void): () => void {
  const unsubscribe = pb.realtime.subscribe(`presence/${id}`, (data: unknown) => callback(data as PresenceMessage));
  // A failed subscription still lets the person be announced: the others see them, they just see nobody.
  void unsubscribe.then(onReady, onReady);
  return () => {
    void unsubscribe.then((fn) => fn()).catch(() => undefined);
  };
}

/** Sends a keyed patch to a base's document. A change a locked view forbids is a 403. */
export async function patchBaseDoc(id: string, patch: BaseDocPatchRequest): Promise<Item> {
  return toItem(await pb.send<Record<string, unknown>>(`/api/items/${id}/basedoc`, { method: 'PATCH', body: patch }));
}

/** Sends an element patch to a whiteboard. */
export async function patchElements(id: string, patch: ElementsPatchRequest): Promise<Item> {
  return toItem(await pb.send<Record<string, unknown>>(`/api/items/${id}/elements`, { method: 'PATCH', body: patch }));
}

/** Moves items into a folder (or `root`). With `suffix`, name clashes are resolved by renaming the moved items. */
export async function moveItems(ids: string[], target: string, conflict: NameConflictMode = 'error'): Promise<Item[]> {
  const response = await pb.send<{ items: Record<string, unknown>[] }>('/api/items/move', {
    method: 'POST',
    body: { ids, target, conflict },
  });
  return toItems(response.items);
}

/** What a move that may replace or rename did: the moved rows, and the items of the target that went to the trash. */
export interface MoveOutcome {
  items: Item[];
  replaced: string[];
}

/**
 * Moves items and settles name clashes: `replace` trashes the clashing items of the target (answered in `replaced`, for
 * Undo), `names` gives moved items the name they must have on arrival (Undo puts them back under their own).
 */
export async function moveItemsWith(ids: string[], target: string, options: { conflict: NameConflictMode | 'replace'; names?: Record<string, string> }): Promise<MoveOutcome> {
  const response = await pb.send<{ items: Record<string, unknown>[]; replaced?: string[] }>('/api/items/move', {
    method: 'POST',
    body: { ids, target, conflict: options.conflict, names: options.names },
  });
  return { items: toItems(response.items), replaced: response.replaced ?? [] };
}

/** The ids of the items whose names are already taken in the target folder; nothing is moved. */
export async function moveClashes(ids: string[], target: string): Promise<string[]> {
  const response = await pb.send<{ clashes: string[] }>('/api/items/move', { method: 'POST', body: { ids, target, dryRun: true } });
  return response.clashes;
}

/**
 * Deep-copies items into a folder (or `root`). Returns the new roots. A copy of more than 1,000 items runs on the server
 * as a job: the answer is a job id, a progress toast follows it, and the copies arrive through the folder's realtime
 * event, so the list is empty here; `onJob` gets the ids of the root copies the job made, as a promise.
 */
export async function copyItems(ids: string[], target: string, onJob?: (roots: Promise<string[]>) => void): Promise<Item[]> {
  const response = await pb.send<{ items?: Record<string, unknown>[]; jobId?: string; total?: number }>('/api/items/copy', { method: 'POST', body: { ids, target } });
  if (response.jobId) {
    const roots = trackCopyJob(response.jobId, response.total ?? 0);
    onJob?.(roots);
    return [];
  }
  return toItems(response.items ?? []);
}

/** "Save to drive": creates a file named `name` in `parent` ('' or `root` for the workspace root) on an inline asset's blob. */
export async function saveAssetToDrive(sha: string, input: { workspace: string; parent: string; name: string }): Promise<Item> {
  const response = await pb.send<{ item: Record<string, unknown> }>(`/api/assets/${sha}/save`, { method: 'POST', body: input });
  return toItem(response.item);
}

/** Moves an item and its subtree to the trash. */
export async function trashItem(id: string): Promise<void> {
  await pb.send(`/api/items/${id}`, { method: 'DELETE' });
}

/** Restores a trash root with its subtree. */
export async function restoreItem(id: string): Promise<Item> {
  const response = await pb.send<{ item: Record<string, unknown> }>(`/api/items/${id}/restore`, { method: 'POST' });
  return toItem(response.item);
}

/** Turns a page into a folder with the page as its index. */
export async function promoteItem(id: string, conflict: NameConflictMode = 'suffix', folderId?: string): Promise<{ folder: Item; index: Item }> {
  const response = await pb.send<{ folder: Record<string, unknown>; index: Record<string, unknown> }>(`/api/items/${id}/promote`, {
    method: 'POST',
    body: folderId ? { conflict, folderId } : { conflict },
  });
  return { folder: toItem(response.folder), index: toItem(response.index) };
}

/**
 * Makes pages subpages of a page in one server transaction: the page is promoted first (under `folderId`) when it is
 * not a page folder yet. Returns the folder, the index page and the moved pages.
 */
export async function nestItems(pageId: string, ids: string[], folderId: string, conflict: NameConflictMode = 'suffix'): Promise<Item[]> {
  const response = await pb.send<{ items: Record<string, unknown>[] }>(`/api/items/${pageId}/nest`, { method: 'POST', body: { ids, folderId, conflict } });
  return toItems(response.items);
}

/** Converts a folder that holds only its index back into the page. */
export async function demoteItem(id: string, conflict: NameConflictMode = 'suffix'): Promise<Item> {
  const response = await pb.send<{ item: Record<string, unknown> }>(`/api/items/${id}/demote`, { method: 'POST', body: { conflict } });
  return toItem(response.item);
}

/** Permanently deletes one trash root and everything below it. */
export async function purgeTrashItem(id: string): Promise<void> {
  await pb.send(`/api/trash/${id}`, { method: 'DELETE' });
}

/** Permanently deletes everything in a workspace's trash. Returns how many roots were purged. */
export async function emptyTrash(workspace: string): Promise<number> {
  const response = await pb.send<{ purged: number }>('/api/trash', { method: 'DELETE', query: { workspace } });
  return response.purged;
}

// ============================================================================
// Realtime
// ============================================================================

/** A realtime change to an item. The block fields are present only for a fresh page patch. */
export interface ItemEvent {
  action: 'create' | 'update' | 'delete';
  item: Item;
  changedBlockIds?: string[];
  deletedBlocks?: string[];
  blockOrders?: Record<string, number>;
}

interface RealtimeMessage {
  action: 'create' | 'update' | 'delete';
  record: Record<string, unknown>;
  changedBlockIds?: string[];
  deletedBlocks?: string[];
  blockOrders?: Record<string, number>;
}

/**
 * Calls `onReady` once the server has confirmed a subscription (true), or once it failed (false). Events of changes made
 * before the confirmation never arrive, so the caller fetches what changed meanwhile.
 */
function reportReady(subscribed: Promise<unknown>, onReady: ((confirmed: boolean) => void) | undefined): void {
  if (onReady) subscribed.then(() => onReady(true), () => onReady(false));
}

/** Subscribes to item changes (`items/*`). The callback filters by workspace itself. Returns the unsubscribe function. */
export function subscribeToItems(callback: (event: ItemEvent) => void, onReady?: (confirmed: boolean) => void): () => void {
  const unsubscribe = pb.collection('items').subscribe<Record<string, unknown>>('*', (e) => {
    const message = e as unknown as RealtimeMessage;
    callback({
      action: message.action,
      item: toItem(message.record),
      changedBlockIds: message.changedBlockIds,
      deletedBlocks: message.deletedBlocks,
      blockOrders: message.blockOrders,
    });
  });
  reportReady(unsubscribe, onReady);
  return () => {
    void unsubscribe.then((fn) => fn()).catch(() => undefined);
  };
}

/**
 * Calls back when the realtime connection comes back after a drop: PocketBase announces every connection with
 * `PB_CONNECT`, and a reconnect gets a new client id. Events sent while the connection was down are lost, so the caller
 * refetches. The first connection does not call back.
 */
export function subscribeToReconnect(callback: () => void): () => void {
  let clientId = pb.realtime.clientId;
  const unsubscribe = pb.realtime.subscribe('PB_CONNECT', (data: unknown) => {
    const next = (data as { clientId?: string } | null)?.clientId ?? '';
    if (clientId && next && next !== clientId) callback();
    if (next) clientId = next;
  });
  return () => {
    void unsubscribe.then((fn) => fn()).catch(() => undefined);
  };
}

/** Subscribes to the folder events of one folder (`folders/<id>`, or `folders/root:<workspace>`), or to a workspace's structure topic. */
export function subscribeToFolder(
  topic: string,
  callback: (event: { folder: string; changed: number }) => void,
  onReady?: (confirmed: boolean) => void,
): () => void {
  const unsubscribe = pb.realtime.subscribe(`folders/${topic}`, (data: unknown) => {
    const event = data as { folder?: string; changed?: number };
    callback({ folder: event.folder ?? topic, changed: event.changed ?? 1 });
  });
  reportReady(unsubscribe, onReady);
  return () => {
    void unsubscribe.then((fn) => fn()).catch(() => undefined);
  };
}
