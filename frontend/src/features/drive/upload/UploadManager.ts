/**
 * @file UploadManager.ts
 * @description Runs the uploads: makes the folders a pick needs, sends big files through the resumable endpoint (three at a time, 8 MB chunks), groups small files into batch requests, asks what to do about taken names, pauses, resumes, retries, and keeps every file that has not gone yet in IndexedDB, so a reload carries the whole queue on (only files over 1 GB, while online, are not copied).
 *
 * The manager owns the truth about every task and the `File` objects; `uploadStore` is a copy of the tasks for the UI,
 * refreshed at most every 100 ms so thousands of tiny files do not re-render the tray thousands of times.
 * Used by: the upload host, the tray, the conflict dialog.
 */
import { generateId } from '@/api/client';
import {
  BATCH_FILE_LIMIT,
  BATCH_MAX_BYTES,
  BATCH_MAX_FILES,
  createTusUpload,
  ensureFolders,
  postBatch,
  type ConflictMode,
  type TusUpload,
  type UploadOutcome,
} from '@/api/uploadsApi';
import { listQueuedDriveFiles, queueDriveFile, removeQueuedDriveFiles } from '@/sync/uploadQueue';
import { useDriveStore } from '@/stores/driveStore';
import { FINISHED, useUploadStore, type TaskStatus, type UploadTask } from '@/stores/uploadStore';
import type { Picked } from './collect';
import { offerBulkUndo } from './bulkUndo';

/** Big uploads running at once. Batches count against the same limit. */
export const CONCURRENCY = 3;
/** Files above this size are not kept in IndexedDB while uploading online: copying them would cost more than it saves. Everything smaller is kept, small files included, or a reload would drop the queue's waiting photos. */
export const PERSIST_LIMIT_BYTES = 1024 * 1024 * 1024;
/** How often task changes reach the store (ms). */
const FLUSH_MS = 100;
/** Folder paths per ensure request (the server accepts 5,000). */
const ENSURE_CHUNK = 1000;
/** How long changed folders wait before their listings reload (ms). Realtime announces them too; this covers a tab whose subscription was not up yet. */
const REFRESH_MS = 1000;
/** How many times a batch is repeated after a failed request, before its files fail. */
const BATCH_RETRIES = 2;

/** The parts of the outside world the manager uses, so tests can replace them. */
export interface UploadDeps {
  ensureFolders: typeof ensureFolders;
  postBatch: typeof postBatch;
  createTusUpload: typeof createTusUpload;
  persist: typeof queueDriveFile;
  unpersist: typeof removeQueuedDriveFiles;
  listPersisted: typeof listQueuedDriveFiles;
  isOnline: () => boolean;
}

const defaultDeps: UploadDeps = {
  ensureFolders,
  postBatch,
  createTusUpload,
  persist: queueDriveFile,
  unpersist: removeQueuedDriveFiles,
  listPersisted: listQueuedDriveFiles,
  isOnline: () => typeof navigator === 'undefined' || navigator.onLine,
};

/** Where a pick goes. */
export interface UploadTarget {
  workspace: string;
  /** The folder id; '' is the workspace root. */
  parent: string;
}

const PERSIST_PREFIX = 'file:';

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'The upload failed';
}

/** The HTTP status of a PocketBase client error, if it has one. */
function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
}

export class UploadManager {
  private readonly tasks = new Map<string, UploadTask>();
  private readonly files = new Map<string, File>();
  private readonly tus = new Map<string, TusUpload>();
  private readonly batches = new Map<string, AbortController>();
  /** Ids of queued tasks, oldest first. */
  private queue: string[] = [];
  private active = 0;
  private dirty = new Map<string, Partial<UploadTask>>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private forgotten: string[] = [];
  private forgetTimer: ReturnType<typeof setTimeout> | null = null;
  private touched = new Set<string>();
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  /** Device copies still being written: a file that finishes first waits for its write before its copy is deleted, or a reload would send it again. */
  private persisting = new Map<string, Promise<void>>();

  constructor(private readonly deps: UploadDeps = defaultDeps) {}

  // ==========================================================================
  // Adding
  // ==========================================================================

  /** Adds a pick to the queue. Resolves when its folders exist and its files are queued. */
  async add(picked: Picked, target: UploadTarget): Promise<void> {
    if (picked.files.length === 0 && picked.dirs.length === 0) return;
    const sessionChoice = useUploadStore.getState().sessionConflict;
    const online = this.deps.isOnline();
    const added: UploadTask[] = [];

    for (const { file, dir } of picked.files) {
      const task: UploadTask = {
        id: generateId(),
        workspace: target.workspace,
        name: file.name,
        rootParent: target.parent,
        dir,
        parent: dir === '' ? target.parent : null,
        size: file.size,
        mime: file.type,
        mode: file.size < BATCH_FILE_LIMIT ? 'batch' : 'tus',
        conflict: sessionChoice ?? 'ask',
        status: online ? 'preparing' : 'offline',
        sent: 0,
      };
      this.tasks.set(task.id, task);
      this.files.set(task.id, file);
      added.push(task);
      if (!online || task.size <= PERSIST_LIMIT_BYTES) this.persistTask(task, file);
    }
    useUploadStore.getState().add(added);
    if (!online) return;
    await this.prepare(added, picked.dirs, target);
  }

  /** Brings tasks that were stored on the device back, for example after a reload. */
  async restore(): Promise<void> {
    const rows = await this.deps.listPersisted();
    const added: UploadTask[] = [];
    for (const row of rows) {
      const id = row.id.startsWith(PERSIST_PREFIX) ? row.id.slice(PERSIST_PREFIX.length) : row.id;
      if (this.tasks.has(id)) continue;
      const task: UploadTask = {
        id,
        workspace: row.workspace,
        name: row.name,
        rootParent: row.parent,
        dir: row.dir,
        parent: row.dir === '' ? row.parent : null,
        size: row.size,
        mime: row.mime,
        mode: row.size < BATCH_FILE_LIMIT ? 'batch' : 'tus',
        conflict: row.conflict,
        status: this.deps.isOnline() ? 'preparing' : 'offline',
        sent: 0,
      };
      this.tasks.set(id, task);
      this.files.set(id, row.file);
      added.push(task);
    }
    if (added.length === 0) return;
    useUploadStore.getState().add(added);
    if (this.deps.isOnline()) await this.prepare(added, [], null);
  }

  /** Creates the folders the tasks need, then queues them. */
  private async prepare(tasks: UploadTask[], extraDirs: readonly string[], target: UploadTarget | null): Promise<void> {
    // One ensure call per destination root: restored tasks may come from different workspaces and folders.
    const groups = new Map<string, { workspace: string; parent: string; dirs: Set<string>; tasks: UploadTask[] }>();
    for (const task of tasks) {
      const key = `${task.workspace}|${task.rootParent}`;
      let group = groups.get(key);
      if (!group) {
        group = { workspace: task.workspace, parent: task.rootParent, dirs: new Set(), tasks: [] };
        groups.set(key, group);
      }
      group.tasks.push(task);
      if (task.dir) group.dirs.add(task.dir);
    }
    if (target) {
      const key = `${target.workspace}|${target.parent}`;
      for (const dir of extraDirs) groups.get(key)?.dirs.add(dir);
      // A pick of only empty folders has no tasks but still wants its folders.
      if (!groups.has(key) && extraDirs.length > 0) groups.set(key, { workspace: target.workspace, parent: target.parent, dirs: new Set(extraDirs), tasks: [] });
    }

    for (const group of groups.values()) {
      try {
        const folders = await this.ensureAll(group.workspace, group.parent, [...group.dirs]);
        for (const task of group.tasks) {
          if (task.status === 'cancelled') continue;
          const parent = task.dir === '' ? task.rootParent : folders[task.dir];
          if (parent === undefined) {
            this.set(task.id, { status: 'failed', error: 'The folder could not be created' });
            continue;
          }
          this.set(task.id, { parent, status: 'queued' });
          this.queue.push(task.id);
          this.touch(task.rootParent);
        }
      } catch (error) {
        const offline = !this.deps.isOnline();
        for (const task of group.tasks) {
          this.set(task.id, offline ? { status: 'offline' } : { status: 'failed', error: errorMessage(error) });
        }
      }
    }
    this.pump();
  }

  private async ensureAll(workspace: string, parent: string, dirs: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (let i = 0; i < dirs.length; i += ENSURE_CHUNK) {
      Object.assign(out, await this.deps.ensureFolders(workspace, parent, dirs.slice(i, i + ENSURE_CHUNK)));
    }
    return out;
  }

  // ==========================================================================
  // Scheduling
  // ==========================================================================

  private pump(): void {
    if (useUploadStore.getState().paused || !this.deps.isOnline()) return;
    while (this.active < CONCURRENCY) {
      const id = this.queue.shift();
      if (id === undefined) break;
      const task = this.tasks.get(id);
      if (!task || task.status !== 'queued') continue;
      if (task.mode === 'tus') this.runTus(task);
      else this.runBatch(task);
    }
    this.settle();
  }

  /** Called when nothing is left to do: forget the "apply to all" choice and fold the tray. */
  private settle(): void {
    if (this.active > 0 || this.queue.length > 0) return;
    const open = [...this.tasks.values()].some((t) => !FINISHED.has(t.status) && t.status !== 'conflict');
    if (!open) {
      // The last file is in: reload the touched folders now, with the tray's "Uploaded", so a folder row never shows the count of a second ago.
      this.flush();
      this.refreshNow();
      const waitingForUser = [...this.tasks.values()].some((t) => t.status === 'conflict');
      if (!waitingForUser) {
        const choice = useUploadStore.getState().sessionConflict;
        if (choice === 'replace' || choice === 'suffix') {
          // "Apply to all" answered many conflicts: offer to take it back.
          const touched = [...this.tasks.values()].filter((t) => t.status === 'done' && t.itemId && t.conflict === choice && (choice === 'replace' || (t.finalName && t.finalName !== t.name)));
          offerBulkUndo(choice, touched.map((t) => t.itemId as string));
        }
        useUploadStore.getState().setSessionConflict(null);
      }
    }
  }

  private runTus(task: UploadTask): void {
    const file = this.files.get(task.id);
    if (!file || task.parent === null) {
      this.set(task.id, { status: 'failed', error: 'The file is no longer available' });
      return;
    }
    this.active++;
    this.set(task.id, { status: 'uploading', error: undefined });

    const upload = this.deps.createTusUpload({
      file,
      workspace: task.workspace,
      parent: task.parent,
      name: task.name,
      conflict: task.conflict,
      onProgress: (sent) => this.set(task.id, { sent }),
      onDone: (outcome) => {
        this.release(task.id);
        this.applyOutcome(task.id, outcome);
        this.pump();
      },
      onError: ({ message, status }) => {
        this.release(task.id);
        if (status === 409) this.set(task.id, { status: 'conflict', sent: 0, error: undefined });
        else if (!this.deps.isOnline() && status === undefined) this.set(task.id, { status: 'offline' });
        else this.set(task.id, { status: 'failed', error: message });
        this.pump();
      },
    });
    this.tus.set(task.id, upload);
    upload.start();
  }

  /** Frees the slot a running task held. */
  private release(id: string): void {
    if (this.tus.delete(id) || this.batches.delete(id)) this.active = Math.max(0, this.active - 1);
  }

  /** Takes up to 50 queued small files for the same folder (and conflict mode), 32 MB at most, and sends them in one request. */
  private runBatch(first: UploadTask): void {
    const group: UploadTask[] = [first];
    let bytes = first.size;
    const rest: string[] = [];
    for (const id of this.queue) {
      const next = this.tasks.get(id);
      const fits =
        next?.status === 'queued' &&
        next.mode === 'batch' &&
        group.length < BATCH_MAX_FILES &&
        bytes + next.size <= BATCH_MAX_BYTES - 1024 * 1024 &&
        next.workspace === first.workspace &&
        next.parent === first.parent &&
        next.conflict === first.conflict;
      if (fits && next) {
        group.push(next);
        bytes += next.size;
      } else {
        rest.push(id);
      }
    }
    this.queue = rest;
    void this.sendBatch(group, 0);
  }

  private async sendBatch(group: UploadTask[], attempt: number): Promise<void> {
    const leader = group[0];
    if (!leader || leader.parent === null) return;
    const files = group.map((t) => this.files.get(t.id)).filter((f): f is File => f !== undefined);
    if (files.length !== group.length) {
      for (const t of group) this.set(t.id, { status: 'failed', error: 'The file is no longer available' });
      this.pump();
      return;
    }
    const controller = new AbortController();
    if (attempt === 0) {
      this.active++;
      for (const t of group) this.set(t.id, { status: 'uploading', error: undefined });
    }
    this.batches.set(leader.id, controller);

    try {
      const results = await this.deps.postBatch(leader.workspace, leader.parent, leader.conflict, files, controller.signal);
      group.forEach((t, i) => {
        const outcome = results[i];
        if (outcome) this.applyOutcome(t.id, outcome, t);
        else this.set(t.id, { status: 'failed', error: 'The server did not answer for this file' });
      });
    } catch (error) {
      if (!this.deps.isOnline()) {
        for (const t of group) if (this.tasks.get(t.id)?.status === 'uploading') this.set(t.id, { status: 'offline' });
      } else if (attempt < BATCH_RETRIES && (statusOf(error) === undefined || (statusOf(error) ?? 0) >= 500)) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
        return this.sendBatch(group, attempt + 1);
      } else {
        for (const t of group) this.set(t.id, { status: 'failed', error: errorMessage(error) });
      }
    }
    this.release(leader.id);
    this.pump();
  }

  /** Records what the server did with a file. */
  private applyOutcome(id: string, outcome: UploadOutcome, task: UploadTask | undefined = this.tasks.get(id)): void {
    if (!task || task.status === 'cancelled') return;
    switch (outcome.status) {
      case 'created':
      case 'replaced':
        this.set(id, { status: 'done', sent: task.size, itemId: outcome.item, finalName: outcome.name, warning: outcome.warning });
        this.touch(task.rootParent, task.parent);
        this.forget(id);
        break;
      case 'skipped':
        this.set(id, { status: 'skipped', sent: task.size, itemId: outcome.item });
        this.forget(id);
        break;
      default:
        if (outcome.code === 409) this.set(id, { status: 'conflict', sent: 0, error: undefined });
        else this.set(id, { status: 'failed', error: outcome.error ?? 'The upload failed' });
    }
  }

  // ==========================================================================
  // User actions
  // ==========================================================================

  /** Pauses everything: running tus uploads stop where they are, queued files wait. A running batch finishes. */
  pauseAll(): void {
    useUploadStore.getState().setPaused(true);
    for (const task of this.tasks.values()) if (task.status === 'uploading' && task.mode === 'tus') this.pauseTask(task.id);
  }

  resumeAll(): void {
    useUploadStore.getState().setPaused(false);
    for (const task of this.tasks.values()) if (task.status === 'paused') this.enqueue(task.id);
    this.pump();
  }

  pauseTask(id: string): void {
    const task = this.tasks.get(id);
    if (!task) return;
    if (task.status === 'uploading' && task.mode === 'tus') {
      const upload = this.tus.get(id);
      this.release(id);
      this.set(id, { status: 'paused' });
      void upload?.abort();
      this.pump();
    } else if (task.status === 'queued') {
      this.queue = this.queue.filter((q) => q !== id);
      this.set(id, { status: 'paused' });
    }
  }

  resumeTask(id: string): void {
    if (this.tasks.get(id)?.status !== 'paused') return;
    this.enqueue(id);
    this.pump();
  }

  /** Stops a file for good: a started tus upload is deleted on the server. */
  cancelTask(id: string): void {
    const task = this.tasks.get(id);
    if (!task || FINISHED.has(task.status)) return;
    const upload = this.tus.get(id);
    if (upload) {
      this.release(id);
      void upload.terminate().catch(() => undefined);
    }
    this.queue = this.queue.filter((q) => q !== id);
    this.set(id, { status: 'cancelled' });
    this.forget(id);
    this.pump();
  }

  /** Stops everything that has not finished. */
  cancelAll(): void {
    for (const task of this.tasks.values()) this.cancelTask(task.id);
  }

  /** Sends a failed file again from the start. */
  retryTask(id: string): void {
    const task = this.tasks.get(id);
    if (task?.status !== 'failed') return;
    this.set(id, { sent: 0, error: undefined });
    this.enqueue(id);
    this.pump();
  }

  /**
   * Answers a name conflict. `skip` leaves the existing item alone; `suffix` keeps both; `replace` adds a version.
   * With `applyToAll` the choice also settles every other waiting conflict and the ones that arrive later.
   */
  resolveConflict(id: string, choice: Exclude<ConflictMode, 'ask'>, applyToAll = false): void {
    const ids = applyToAll ? [...this.tasks.values()].filter((t) => t.status === 'conflict').map((t) => t.id) : [id];
    if (applyToAll) useUploadStore.getState().setSessionConflict(choice);
    for (const taskId of ids) {
      const task = this.tasks.get(taskId);
      if (task?.status !== 'conflict') continue;
      if (choice === 'skip') {
        this.set(taskId, { status: 'skipped', conflict: choice, sent: task.size });
        this.forget(taskId);
      } else {
        this.set(taskId, { conflict: choice, sent: 0 });
        this.enqueue(taskId);
      }
    }
    this.pump();
  }

  /** Removes finished files from the tray (failed ones stay until retried or cancelled). */
  clearFinished(): void {
    this.flush(); // the store must know the final statuses before it drops them
    for (const [id, task] of this.tasks) if (task.status !== 'failed' && FINISHED.has(task.status)) this.drop(id);
    useUploadStore.getState().clearFinished();
  }

  // ==========================================================================
  // Network
  // ==========================================================================

  /** The browser lost the network: running uploads wait; batches fail and are marked offline. */
  goOffline(): void {
    for (const task of this.tasks.values()) {
      if (task.status === 'uploading' && task.mode === 'tus') {
        const upload = this.tus.get(task.id);
        this.release(task.id);
        this.set(task.id, { status: 'offline' });
        void upload?.abort();
      }
    }
    for (const controller of this.batches.values()) controller.abort();
  }

  /** The network is back: everything that waited goes on (tus resumes from what the server has). */
  goOnline(): void {
    const needFolders: UploadTask[] = [];
    for (const task of this.tasks.values()) {
      if (task.status !== 'offline') continue;
      if (task.parent === null) needFolders.push(task);
      else this.enqueue(task.id);
    }
    if (needFolders.length > 0) {
      for (const task of needFolders) this.set(task.id, { status: 'preparing' });
      void this.prepare(needFolders, [], null);
    }
    this.pump();
  }

  // ==========================================================================
  // Internals
  // ==========================================================================

  private enqueue(id: string): void {
    this.set(id, { status: 'queued' });
    if (!this.queue.includes(id)) this.queue.push(id);
  }

  /** Applies a change at once to the manager's copy and schedules it for the store. */
  private set(id: string, changes: Partial<UploadTask>): void {
    const task = this.tasks.get(id);
    if (!task) return;
    const next = { ...task, ...changes };
    this.tasks.set(id, next);
    this.dirty.set(id, { ...this.dirty.get(id), ...changes });
    this.flushTimer ??= setTimeout(() => this.flush(), FLUSH_MS);
  }

  /** Sends pending changes to the store now. */
  flush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (this.dirty.size === 0) return;
    const updates = Object.fromEntries(this.dirty);
    this.dirty = new Map();
    useUploadStore.getState().patch(updates);
  }

  /** Remembers folders whose listings changed and reloads them shortly, once per interval however many files arrive. */
  private touch(...folders: Array<string | null>): void {
    for (const folder of folders) if (folder !== null) this.touched.add(folder);
    this.refreshTimer ??= setTimeout(() => this.refreshNow(), REFRESH_MS);
  }

  private refreshNow(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    const folders = [...this.touched];
    this.touched.clear();
    for (const folder of folders) useDriveStore.getState().invalidate(folder);
  }

  private persistTask(task: UploadTask, file: File): void {
    const key = `${PERSIST_PREFIX}${task.id}`;
    const written = this.deps
      .persist({
        id: key,
        workspace: task.workspace,
        mime: task.mime,
        name: task.name,
        size: task.size,
        file,
        parent: task.rootParent,
        dir: task.dir,
        conflict: task.conflict,
      })
      .catch(() => undefined) // out of space: the upload still runs, it just will not survive a reload
      .finally(() => this.persisting.delete(key));
    this.persisting.set(key, written);
  }

  /** The file finished or was cancelled: stop keeping its bytes on the device and in memory. */
  private forget(id: string): void {
    this.files.delete(id);
    this.forgotten.push(`${PERSIST_PREFIX}${id}`);
    this.forgetTimer ??= setTimeout(() => {
      const ids = this.forgotten;
      this.forgotten = [];
      this.forgetTimer = null;
      const writes = ids.map((key) => this.persisting.get(key)).filter((write): write is Promise<void> => write !== undefined);
      void Promise.all(writes)
        .then(() => this.deps.unpersist(ids))
        .catch(() => undefined);
    }, 500);
  }

  private drop(id: string): void {
    this.tasks.delete(id);
    this.files.delete(id);
  }

  /** Test helper: the status of every task. */
  statuses(): Record<string, TaskStatus> {
    return Object.fromEntries([...this.tasks].map(([id, t]) => [id, t.status]));
  }
}

/** The manager of this window. */
export const uploadManager = new UploadManager();
