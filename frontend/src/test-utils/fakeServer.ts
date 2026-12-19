/**
 * @file fakeServer.ts
 * @description An in-memory stand-in for the item and task endpoints, for sync engine tests. It follows the contracts in
 * docs/api/items.md and docs/api/patch-realtime.md closely enough to test merging and replay: name normalisation and
 * clashes, soft deletes that bump neither `updated` nor realtime (as the SQL statements on the real server), block and
 * element patches, and realtime events delivered asynchronously, with subscriptions whose confirmation a test can hold.
 * Used by: the sync engine tests (`itemsApi` and `taskRecordsApi` are mocked with `fakeItemsApi` and `fakeTasksApi`).
 */
import type { BaseDocPatchRequest, ItemEvent } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';
import { ITEM_TYPE_SPECS, type ItemType } from '@/generated/itemTypes';
import { inSyncSet } from '@/items/registry';
import { applyBaseDocPatch } from '@/sync/baseDocMerge';
import { incomingElementWins } from '@/sync/whiteboardMerge';

interface ServerItem extends Omit<Item, 'nativeCount' | 'lazyCount' | 'childCount'> {
  doc: unknown;
}

type Listener = (event: ItemEvent) => void;
type TaskListener = (action: 'create' | 'update' | 'delete', task: TaskRecord) => void;

class ServerError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function pbTime(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ');
}

function parse(value: string): number {
  return new Date(value.replace(' ', 'T')).getTime();
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class FakeServer {
  items = new Map<string, ServerItem>();
  tasks = new Map<string, TaskRecord>();
  /** When false every call fails like a lost connection. */
  online = true;
  /** One entry per mutating call, in order. */
  calls: string[] = [];

  private last = 0;
  private seq = 0;
  private itemListeners = new Set<Listener>();
  private taskListeners = new Set<TaskListener>();
  private folderListeners = new Map<string, Set<(event: { folder: string; changed: number }) => void>>();
  private reconnectListeners = new Set<() => void>();
  /** While set, new subscriptions wait for `confirmSubscriptions` (see `holdSubscriptions`). */
  private holding = false;
  private unconfirmed: Array<() => void> = [];

  /** A strictly increasing server time. */
  private now(): number {
    this.last = Math.max(Date.now(), this.last + 1);
    return this.last;
  }

  private guard(): void {
    if (!this.online) throw new ServerError(0, 'Failed to fetch');
  }

  /** Puts an item on the server directly, without a client (test setup). */
  seed(partial: Partial<ServerItem> & Pick<ServerItem, 'id' | 'workspace' | 'type' | 'name'>): ServerItem {
    const time = pbTime(this.now());
    const parent = partial.parent ?? '';
    const item: ServerItem = {
      created: time,
      updated: time,
      createdBy: 'u',
      updatedBy: 'u',
      lastEditedBy: 'u',
      parent,
      path: this.pathUnder(parent),
      order: 0,
      icon: '',
      color: '',
      cover: null,
      tags: null,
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
      deleted: '',
      hidden: false,
      system: '',
      dailyNoteDate: '',
      viewSettings: null,
      doc: null,
      ...partial,
    };
    this.items.set(item.id, item);
    return item;
  }

  seedTask(task: Partial<TaskRecord> & Pick<TaskRecord, 'id' | 'workspace' | 'list' | 'title'>): TaskRecord {
    const time = pbTime(this.now());
    const record: TaskRecord = { completed: false, created: time, updated: time, ...task };
    this.tasks.set(record.id, record);
    return record;
  }

  /** Like the real patch endpoints: a base version older than the item is a 409 (the item changed since the sender looked). */
  private checkBase(item: ServerItem, base: number | undefined): void {
    if (base && Date.parse(item.updated.replace(' ', 'T')) > base) throw new ServerError(409, 'The item changed since the base version');
  }

  private pathUnder(parent: string): string {
    if (parent === '') return '/';
    const folder = this.items.get(parent);
    return folder ? `${folder.path}${parent}/` : `/${parent}/`;
  }

  /** The item as the API returns it: counters computed, no document. */
  view(item: ServerItem): Item {
    const { doc: _doc, ...rest } = item;
    void _doc;
    const below = [...this.items.values()].filter((i) => i.deleted === '' && i.path.includes(`/${item.id}/`));
    return {
      ...rest,
      // A folder's size is its subtree's bytes, as the server's counter has it.
      size: ITEM_TYPE_SPECS[item.type].container ? below.reduce((sum, i) => sum + (i.size ?? 0), 0) : rest.size,
      nativeCount: below.filter((i) => ITEM_TYPE_SPECS[i.type].storage === 'doc').length,
      lazyCount: below.filter((i) => ITEM_TYPE_SPECS[i.type].syncPolicy === 'lazy').length,
      childCount: below.filter((i) => i.parent === item.id && !i.hidden).length,
    };
  }

  private emitItem(action: ItemEvent['action'], item: ServerItem, extra: Partial<ItemEvent> = {}): void {
    const event: ItemEvent = { action, item: this.view(item), ...extra };
    for (const listener of this.itemListeners) queueMicrotask(() => listener(clone(event)));
  }

  private notifyFolder(workspace: string, parent: string): void {
    const topic = parent === '' ? `root:${workspace}` : parent;
    for (const listener of this.folderListeners.get(topic) ?? []) listener({ folder: topic, changed: 1 });
  }

  /** Like the real server's structure signal after a move, copy, trash, restore, promote or demote. */
  private signalStructure(workspace: string): void {
    const topic = `structure:${workspace}`;
    for (const listener of this.folderListeners.get(topic) ?? []) listener({ folder: topic, changed: 1 });
  }

  private normalName(name: string, type: ItemType): string {
    const ext = ITEM_TYPE_SPECS[type].extension;
    return ext && !name.toLowerCase().endsWith(ext) ? `${name}${ext}` : name;
  }

  private taken(workspace: string, parent: string, name: string, except?: string): boolean {
    return [...this.items.values()].some(
      (i) => i.workspace === workspace && i.parent === parent && i.deleted === '' && i.id !== except && i.name.toLowerCase() === name.toLowerCase(),
    );
  }

  private suffixed(workspace: string, parent: string, name: string, type: ItemType, except?: string): string {
    if (!this.taken(workspace, parent, name, except)) return name;
    const ext = ITEM_TYPE_SPECS[type].extension ?? '';
    const stem = ext && name.toLowerCase().endsWith(ext) ? name.slice(0, -ext.length) : name;
    for (let n = 2; ; n++) {
      const candidate = `${stem} (${n})${ext}`;
      if (!this.taken(workspace, parent, candidate, except)) return candidate;
    }
  }

  private get(id: string): ServerItem {
    const item = this.items.get(id);
    if (!item) throw new ServerError(404, 'Item not found');
    return item;
  }

  /**
   * Holds the confirmation of new subscriptions, like a server that has not answered the subscribe request yet: they hear
   * nothing until `confirmSubscriptions`. Without it a subscription is live at once and confirmed in the next microtask.
   */
  holdSubscriptions(): void {
    this.holding = true;
  }

  /** Confirms the held subscriptions: from now on they hear events, and their `onReady` is called. */
  confirmSubscriptions(): void {
    this.holding = false;
    const pending = this.unconfirmed;
    this.unconfirmed = [];
    for (const confirm of pending) confirm();
  }

  /** Adds a listener now, or when the held subscriptions are confirmed; returns its removal. */
  private listen<T>(set: Set<T>, listener: T, onReady: ((confirmed: boolean) => void) | undefined): () => void {
    let removed = false;
    const confirm = () => {
      if (removed) return;
      set.add(listener);
      onReady?.(true);
    };
    if (this.holding) {
      this.unconfirmed.push(confirm);
    } else {
      set.add(listener);
      if (onReady) queueMicrotask(() => onReady(true));
    }
    return () => {
      removed = true;
      set.delete(listener);
    };
  }

  /** Simulates the realtime connection coming back after a drop. */
  reconnect(): void {
    for (const listener of this.reconnectListeners) listener();
  }

  /** How many listeners watch a folder topic (`<id>` or `root:<workspace>`). */
  folderListenerCount(topic: string): number {
    return this.folderListeners.get(topic)?.size ?? 0;
  }

  // -- the API ------------------------------------------------------------

  readonly itemsApi = {
    fetchSyncSet: async (workspace: string): Promise<Item[]> => {
      this.guard();
      return [...this.items.values()]
        .filter((i) => i.workspace === workspace && i.deleted === '')
        .map((i) => this.view(i))
        .filter((i) => inSyncSet(i));
    },
    fetchSyncSetSince: async (workspace: string, since: string): Promise<Item[]> => {
      this.guard();
      return [...this.items.values()]
        .filter((i) => i.workspace === workspace && parse(i.updated) >= parse(since))
        .map((i) => this.view(i))
        .filter((i) => inSyncSet(i));
    },
    fetchSyncSetIds: async (workspace: string): Promise<string[]> => {
      this.guard();
      return [...this.items.values()]
        .filter((i) => i.workspace === workspace && i.deleted === '')
        .map((i) => this.view(i))
        .filter((i) => inSyncSet(i))
        .map((i) => i.id);
    },
    fetchItemsByIds: async (ids: readonly string[]): Promise<Item[]> => {
      this.guard();
      return ids.map((id) => this.items.get(id)).filter((i): i is ServerItem => Boolean(i)).map((i) => this.view(i));
    },
    fetchItem: async (id: string): Promise<Item | null> => {
      this.guard();
      const item = this.items.get(id);
      return item ? this.view(item) : null;
    },
    fetchItemDoc: async (id: string): Promise<{ item: Item; doc: string | null } | null> => {
      this.guard();
      const item = this.items.get(id);
      return item ? { item: this.view(item), doc: item.doc == null ? null : JSON.stringify(item.doc) } : null;
    },
    fetchBlocks: async (id: string, blockIds: readonly string[]): Promise<Record<string, unknown>> => {
      this.guard();
      const doc = (this.get(id).doc ?? {}) as Record<string, unknown>;
      return Object.fromEntries(blockIds.filter((b) => b in doc).map((b) => [b, clone(doc[b])]));
    },
    createItem: async (data: { id?: string; workspace: string; parent: string; name: string; type: ItemType; doc?: unknown } & Partial<Item>): Promise<Item> => {
      this.guard();
      const id = data.id ?? `srv${++this.seq}`;
      if (this.items.has(id)) throw Object.assign(new ServerError(400, 'exists'), { data: { id: { code: 'validation_not_unique' } } });
      if (data.parent !== '' && !this.items.get(data.parent)) throw new ServerError(400, 'Unknown parent');
      this.calls.push(`createItem:${id}`);
      const name = this.suffixed(data.workspace, data.parent, this.normalName(data.name, data.type), data.type);
      const { doc, ...rest } = data;
      const item = this.seed({ ...rest, id, name, doc: doc ?? null } as ServerItem);
      this.notifyFolder(item.workspace, item.parent);
      this.emitItem('create', item);
      return this.view(item);
    },
    updateItem: async (id: string, updates: Record<string, unknown>): Promise<Item> => {
      this.guard();
      const item = this.get(id);
      if (item.deleted !== '') throw new ServerError(400, 'Item is in the trash');
      this.calls.push(`updateItem:${id}:${Object.keys(updates).sort().join(',')}`);
      if (typeof updates.name === 'string' && this.taken(item.workspace, item.parent, updates.name, id)) throw new ServerError(409, 'Name taken');
      Object.assign(item, updates, { updated: pbTime(this.now()) });
      this.emitItem('update', item);
      return this.view(item);
    },
    patchPage: async (id: string, patch: { blocks?: Record<string, unknown>; deleted?: string[]; blockOrders?: Record<string, number>; base?: number }): Promise<Item> => {
      this.guard();
      const item = this.get(id);
      this.checkBase(item, patch.base);
      this.calls.push(`patchPage:${id}`);
      const doc = (item.doc && typeof item.doc === 'object' ? item.doc : {}) as Record<string, unknown>;
      for (const [key, block] of Object.entries(patch.blocks ?? {})) doc[key] = clone(block);
      for (const [key, order] of Object.entries(patch.blockOrders ?? {})) {
        const block = doc[key] as { meta?: { order?: number } } | undefined;
        if (block) block.meta = { ...block.meta, order };
      }
      for (const key of patch.deleted ?? []) delete doc[key];
      item.doc = doc;
      item.updated = pbTime(this.now());
      this.emitItem('update', item, {
        changedBlockIds: Object.keys(patch.blocks ?? {}),
        deletedBlocks: patch.deleted,
        blockOrders: patch.blockOrders,
      });
      return this.view(item);
    },
    patchElements: async (id: string, patch: { elements?: Record<string, unknown>; deleted?: string[]; appState?: unknown; base?: number }): Promise<Item> => {
      this.guard();
      const item = this.get(id);
      this.checkBase(item, patch.base);
      this.calls.push(`patchElements:${id}`);
      const doc = (item.doc && typeof item.doc === 'object' ? item.doc : { elements: {}, appState: {}, files: {} }) as { elements: Record<string, unknown>; appState: unknown };
      for (const [key, element] of Object.entries(patch.elements ?? {})) {
        if (!(key in doc.elements) || incomingElementWins(doc.elements[key], element)) doc.elements[key] = clone(element);
      }
      for (const key of patch.deleted ?? []) doc.elements[key] = { ...(doc.elements[key] as object), isDeleted: true };
      if (patch.appState !== undefined) doc.appState = patch.appState;
      item.doc = doc;
      item.updated = pbTime(this.now());
      this.emitItem('update', item);
      return this.view(item);
    },
    patchBaseDoc: async (id: string, patch: BaseDocPatchRequest): Promise<Item> => {
      this.guard();
      const item = this.get(id);
      this.checkBase(item, patch.base);
      this.calls.push(`patchBaseDoc:${id}`);
      item.doc = JSON.parse(applyBaseDocPatch(JSON.stringify(item.doc ?? {}), patch)) as unknown;
      item.updated = pbTime(this.now());
      this.emitItem('update', item);
      return this.view(item);
    },
    moveItems: async (ids: string[], target: string, conflict: 'error' | 'suffix' = 'error'): Promise<Item[]> => {
      this.guard();
      this.calls.push(`moveItems:${ids.join(',')}->${target}`);
      const parent = target === 'root' ? '' : target;
      if (parent !== '' && !this.items.get(parent)) throw new ServerError(400, 'Unknown target');
      const out: Item[] = [];
      for (const id of ids) {
        const item = this.get(id);
        const oldPrefix = `${item.path}${id}/`;
        const name = conflict === 'suffix' ? this.suffixed(item.workspace, parent, item.name, item.type, id) : item.name;
        if (name === item.name && this.taken(item.workspace, parent, name, id)) throw new ServerError(409, 'Name taken');
        const from = item.parent;
        item.parent = parent;
        item.name = name;
        item.path = this.pathUnder(parent);
        item.updated = pbTime(this.now());
        for (const below of this.items.values()) {
          if (below.path.startsWith(oldPrefix)) below.path = `${item.path}${id}/${below.path.slice(oldPrefix.length)}`;
        }
        this.notifyFolder(item.workspace, from);
        this.notifyFolder(item.workspace, parent);
        this.signalStructure(item.workspace);
        out.push(this.view(item));
      }
      return out;
    },
    copyItems: async (ids: string[], target: string): Promise<Item[]> => {
      this.guard();
      this.calls.push(`copyItems:${ids.join(',')}->${target}`);
      const parent = target === 'root' ? '' : target;
      return ids.map((id) => {
        const source = this.get(id);
        const copyId = `srv${++this.seq}`;
        const name = this.suffixed(source.workspace, parent, source.name, source.type);
        this.signalStructure(source.workspace);
        return this.view(this.seed({ ...clone(source), id: copyId, name, parent, path: this.pathUnder(parent) }));
      });
    },
    trashItem: async (id: string): Promise<void> => {
      this.guard();
      const item = this.get(id);
      this.calls.push(`trashItem:${id}`);
      const stamp = pbTime(this.now());
      // Like the real SQL statement: no `updated`, no per-record realtime event.
      for (const other of this.items.values()) {
        if (other.id === id || other.path.includes(`/${id}/`)) {
          other.deleted = stamp;
        }
      }
      this.notifyFolder(item.workspace, item.parent);
      this.signalStructure(item.workspace);
    },
    restoreItem: async (id: string): Promise<Item> => {
      this.guard();
      const item = this.get(id);
      this.calls.push(`restoreItem:${id}`);
      for (const other of this.items.values()) {
        if (other.id === id || other.path.includes(`/${id}/`)) other.deleted = '';
      }
      this.notifyFolder(item.workspace, item.parent);
      this.signalStructure(item.workspace);
      return this.view(item);
    },
    promoteItem: async (id: string, _conflict?: string, folderId?: string): Promise<{ folder: Item; index: Item }> => {
      this.guard();
      const page = this.get(id);
      this.calls.push(folderId ? `promoteItem:${id}=>${folderId}` : `promoteItem:${id}`);
      const folder = this.seed({
        id: folderId ?? `srv${++this.seq}`,
        workspace: page.workspace,
        type: 'folder',
        name: page.name.replace(/\.dpage$/i, ''),
        parent: page.parent,
        index: page.id,
      });
      page.parent = folder.id;
      page.path = `${folder.path}${folder.id}/`;
      page.updated = pbTime(this.now());
      this.notifyFolder(page.workspace, folder.parent);
      this.signalStructure(page.workspace);
      return { folder: this.view(folder), index: this.view(page) };
    },
    nestItems: async (pageId: string, ids: string[], folderId: string): Promise<Item[]> => {
      this.guard();
      const page = this.get(pageId);
      this.calls.push(`nestItems:${pageId}=>${folderId}:${ids.join(',')}`);
      const calls = this.calls.length;
      const parent = this.items.get(page.parent);
      const target = parent && parent.index === pageId ? parent.id : folderId;
      if (target === folderId) await this.itemsApi.promoteItem(pageId, 'suffix', folderId);
      const moved = await this.itemsApi.moveItems(ids, target, 'suffix');
      this.calls.length = calls; // one request on the wire
      return [this.view(this.get(target)), this.view(this.get(pageId)), ...moved];
    },
    demoteItem: async (id: string): Promise<Item> => {
      this.guard();
      const folder = this.get(id);
      this.calls.push(`demoteItem:${id}`);
      const page = this.get(folder.index);
      page.parent = folder.parent;
      page.path = folder.path;
      page.updated = pbTime(this.now());
      this.items.delete(id);
      this.signalStructure(page.workspace);
      return this.view(page);
    },
    fetchChildren: async (folder: string, workspace: string): Promise<{ items: Item[]; nextCursor: string | null }> => {
      this.guard();
      const parent = folder === 'root' ? '' : folder;
      const items = [...this.items.values()].filter((i) => i.workspace === workspace && i.parent === parent && i.deleted === '').map((i) => this.view(i));
      return { items, nextCursor: null };
    },
    subscribeToItems: (listener: Listener, onReady?: (confirmed: boolean) => void): (() => void) => this.listen(this.itemListeners, listener, onReady),
    subscribeToReconnect: (listener: () => void): (() => void) => {
      this.reconnectListeners.add(listener);
      return () => this.reconnectListeners.delete(listener);
    },
    subscribeToFolder: (
      topic: string,
      listener: (event: { folder: string; changed: number }) => void,
      onReady?: (confirmed: boolean) => void,
    ): (() => void) => {
      const set = this.folderListeners.get(topic) ?? new Set();
      this.folderListeners.set(topic, set);
      return this.listen(set, listener, onReady);
    },
  };

  readonly tasksApi = {
    fetchTasks: async (workspace: string): Promise<TaskRecord[]> => {
      this.guard();
      return [...this.tasks.values()].filter((t) => t.workspace === workspace).map(clone);
    },
    fetchTasksSince: async (workspace: string, since: string): Promise<TaskRecord[]> => {
      this.guard();
      return [...this.tasks.values()].filter((t) => t.workspace === workspace && parse(t.updated ?? '') >= parse(since)).map(clone);
    },
    fetchTaskIds: async (workspace: string): Promise<string[]> => (await this.tasksApi.fetchTasks(workspace)).map((t) => t.id),
    fetchTask: async (id: string): Promise<TaskRecord | null> => {
      this.guard();
      const task = this.tasks.get(id);
      return task ? clone(task) : null;
    },
    createTask: async (data: TaskRecord): Promise<TaskRecord> => {
      this.guard();
      if (this.tasks.has(data.id)) throw Object.assign(new ServerError(400, 'exists'), { data: { id: { code: 'validation_not_unique' } } });
      this.calls.push(`createTask:${data.id}`);
      const task = this.seedTask(clone(data));
      for (const listener of this.taskListeners) queueMicrotask(() => listener('create', clone(task)));
      return clone(task);
    },
    updateTask: async (id: string, data: Partial<TaskRecord>): Promise<TaskRecord> => {
      this.guard();
      const task = this.tasks.get(id);
      if (!task) throw new ServerError(404, 'Task not found');
      this.calls.push(`updateTask:${id}:${Object.keys(data).sort().join(',')}`);
      Object.assign(task, clone(data), { updated: pbTime(this.now()) });
      for (const listener of this.taskListeners) queueMicrotask(() => listener('update', clone(task)));
      return clone(task);
    },
    deleteTask: async (id: string): Promise<void> => {
      this.guard();
      const task = this.tasks.get(id);
      if (!task) throw new ServerError(404, 'Task not found');
      this.calls.push(`deleteTask:${id}`);
      this.tasks.delete(id);
      for (const listener of this.taskListeners) queueMicrotask(() => listener('delete', clone(task)));
    },
    subscribeToTasks: (listener: TaskListener, onReady?: (confirmed: boolean) => void): (() => void) => this.listen(this.taskListeners, listener, onReady),
  };
}
