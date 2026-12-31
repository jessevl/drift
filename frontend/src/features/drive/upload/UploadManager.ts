/**
 * @file UploadManager.ts
 * @description Runs the uploads: makes the folders a pick needs, finds out which files are there already, sends big files through the resumable endpoint (three at a time, 8 MB chunks) and groups small ones into batch requests, asks what to do about taken names, and pauses, resumes, retries and cancels.
 *
 * Three rules make it dependable. A file goes out under an id of its own, so sending it again after a lost answer stores
 * nothing twice. A connection that breaks never fails a file: the file goes back to the queue and connection.ts waits for
 * the server. And everything that still has to go is kept on the device (deviceCopies.ts), so a reload carries on where
 * the upload was, with the same counts.
 * Used by: the upload host, the tray, the conflict dialog, the file picker, items/assets/uploadToDrive.ts.
 */
import { generateId } from '@/api/client';
import { BATCH_MAX_BYTES, BATCH_MAX_FILES, TUS_CHUNK_BYTES, type ConflictMode, type UploadOutcome } from '@/api/uploadsApi';
import type { KnownFile } from '@/api/uploadBatch';
import { FINISHED, useUploadStore, type TaskStatus, type UploadTask } from '@/stores/uploadStore';
import { offerBulkUndo } from './bulkUndo';
import type { Picked } from './collect';
import { Connection } from './connection';
import { DeviceCopies, taskIdOf } from './deviceCopies';
import { detailsOf, failureText, KEEPS_BREAKING, LOST, troubleOf, UNREADABLE } from './failures';
import type { UploadTarget } from './prepareGroups';
import { Preparer } from './preparer';
import { newTask, spreadBytes, TaskBoard } from './taskBoard';
import { createUploadDeps, type UploadDeps } from './uploadDeps';
import { UploadLine } from './uploadLine';
import { UploadRuns, type Run } from './uploadRuns';

export type { UploadTarget } from './prepareGroups';

/** Requests at once: big files and batches count against the same limit. */
export const CONCURRENCY = 3;
/** How often a file may break its request before it is sent alone, and before it is given up. */
const TRIES_BEFORE_ALONE = 3;
const TRIES = 6;
/** How often the server may break on a file sent alone. */
const SERVER_TRIES = 3;
/** How long a resumable upload may stand still, and how long the server may take to store its last chunk (ms). */
const STALL_MS = 90_000;
const STORE_MS = 10 * 60_000;
/** How often the files of other tabs are looked at, in case a tab was closed (ms). */
const OTHERS_MS = 30_000;

export class UploadManager {
  private readonly board: TaskBoard;
  private readonly copies: DeviceCopies;
  private readonly connection: Connection;
  private readonly preparer: Preparer;
  private readonly line = new UploadLine();
  private readonly files = new Map<string, File>();
  private readonly runs = new UploadRuns((ids) => this.broke(ids));
  /** How often each file broke its request. */
  private readonly tries = new Map<string, number>();
  /** Files refused because the storage is full: they go again when the user resumes. */
  private readonly noRoom = new Set<string>();
  private batchBytes = BATCH_MAX_BYTES - 1024 * 1024;
  private othersTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: UploadDeps = createUploadDeps()) {
    this.board = new TaskBoard(deps.session, () => this.copies.leaving());
    this.copies = new DeviceCopies(deps, deps.session.owner, () => this.board.remember());
    this.connection = new Connection({
      probe: () => this.deps.probe(),
      onChange: (hold) => useUploadStore.getState().setHold(hold),
      onBlame: (ids) => this.blame(ids),
      onRelease: () => this.carryOn(),
    });
    this.preparer = new Preparer({ deps, board: this.board, connection: this.connection, fileOf: (id) => this.files.get(id), onVerdict: (task, verdict) => this.place(task, verdict), pump: () => this.pump() });
  }

  /** Adds a pick to the queue. Resolves when its folders exist and it is clear which files have to be sent; offline, when the device has them. */
  async add(picked: Picked, target: UploadTarget): Promise<void> {
    if (picked.files.length === 0 && picked.dirs.length === 0) return;
    const conflict = useUploadStore.getState().sessionConflict ?? 'ask';
    const online = this.deps.isOnline();
    const added = picked.files.map(({ file, dir }) => {
      const task = newTask({ id: generateId(), workspace: target.workspace, name: file.name, parent: target.parent, dir, size: file.size, mime: file.type, conflict }, online);
      this.files.set(task.id, file);
      return task;
    });
    const again = this.board.lostAmong(added); // files the browser had lost, picked again: the new tasks take their place
    for (const id of again) this.copies.forget(id);
    this.board.drop(again);
    this.board.add(added);
    this.copies.add(added.map((task) => ({ task, file: this.files.get(task.id) as File })));
    this.board.remember();
    if (online) await this.preparer.prepare(added, { dirs: picked.dirs, target });
    else await this.copies.settled();
  }

  /** Brings back what was on its way before the page was reloaded, or in a tab that is gone. */
  async restore(): Promise<void> {
    const rows = await this.deps.listPersisted();
    const before = this.deps.session.adopted();
    const over = new Set(before?.over);
    const added: UploadTask[] = [];
    for (const row of rows) {
      const id = taskIdOf(row.id);
      if (over.has(id)) this.copies.forget(id);
      if (over.has(id) || this.board.get(id)) continue;
      const task = newTask({ ...row, id }, this.deps.isOnline());
      if (row.file) {
        this.files.set(id, row.file);
        this.copies.known(id);
        added.push(task);
      } else added.push({ ...task, status: 'failed', lost: true, error: LOST });
    }
    this.watchOthers();
    if (added.length === 0) return;
    if (before) this.board.adopt(before);
    this.board.add(added);
    this.board.remember();
    if (this.deps.isOnline()) await this.preparer.prepare(added.filter((task) => !task.lost));
  }

  /** A tab that is closed leaves its files to the ones that stay open. */
  private watchOthers(): void {
    if (this.othersTimer || !this.deps.session.othersBusy()) return;
    this.othersTimer = setTimeout(() => {
      this.othersTimer = null;
      void this.restore().catch(() => undefined);
    }, OTHERS_MS);
  }

  /** What to do with a file once its folder has been asked about it. */
  private place(task: UploadTask, verdict: KnownFile): void {
    const existing: UploadOutcome = { name: verdict.name ?? task.name, status: 'skipped', item: verdict.item };
    // An item under the task's own id is this very upload: it arrived, and the page was reloaded before the answer did.
    if (verdict.state === 'same' && verdict.item === task.id) {
      this.board.set(task.id, { arrived: true });
      this.finish(task, { ...existing, status: 'created' });
    } else if (verdict.state === 'same') this.finish(task, existing, true);
    else if (verdict.state === 'taken' && task.conflict === 'skip') this.finish(task, existing);
    else if (verdict.state === 'taken' && task.conflict === 'ask') this.clash(task.id);
    else this.enqueue(task.id);
  }

  // ==========================================================================
  // Sending
  // ==========================================================================

  private pump(): void {
    if (useUploadStore.getState().paused || !this.deps.isOnline()) return;
    while (!this.connection.held && this.runs.size < CONCURRENCY) {
      const task = this.line.next((id) => this.queued(id));
      if (!task) break;
      if (task.mode === 'tus') this.sendResumable(task);
      else void this.sendBatch(this.line.batch(task, (id) => this.queued(id), { files: BATCH_MAX_FILES, bytes: this.batchBytes }));
    }
    this.settle();
  }

  private queued(id: string): UploadTask | undefined {
    const task = this.board.get(id);
    return task?.status === 'queued' ? task : undefined;
  }

  /** Called when nothing is left to do: reload the listings, offer to undo a bulk answer and forget it. */
  private settle(): void {
    if (this.runs.size > 0 || this.line.size > 0) return;
    const tasks = [...this.board.tasks.values()];
    if (tasks.some((t) => !FINISHED.has(t.status) && t.status !== 'conflict')) return;
    // The last file is in: reload the touched folders now, with the tray's "Uploaded", so a folder row never shows the count of a second ago.
    this.board.flush();
    this.board.refresh();
    if (this.connection.held === 'full') {
      this.noRoom.clear(); // nothing waits behind them: they go again when the user retries
      this.connection.release();
    }
    if (tasks.some((t) => t.status === 'conflict')) return;
    const choice = useUploadStore.getState().sessionConflict;
    if (choice === 'replace' || choice === 'suffix') offerBulkUndo(choice, tasks);
    useUploadStore.getState().setSessionConflict(null);
  }

  private begin(run: Run): void {
    this.runs.begin(run);
    for (const id of run.ids) this.board.set(id, { status: 'uploading', error: undefined });
  }

  private sendResumable(task: UploadTask): void {
    const { id, workspace, parent, name, conflict } = task;
    const file = this.files.get(id);
    if (!file || parent === null) return this.fail(id, LOST);
    let first: number | null = null;
    const run: Run = { ids: [id], stop: () => void upload.abort(), terminate: () => upload.terminate(), movedAt: Date.now(), patience: STALL_MS };
    const upload = this.deps.createTusUpload({
      id,
      file,
      workspace,
      parent,
      name,
      conflict,
      onProgress: (sent) => {
        if (!this.runs.has(run)) return;
        run.movedAt = Date.now();
        run.patience = sent >= file.size ? STORE_MS : STALL_MS;
        first ??= sent;
        if (sent - first >= TUS_CHUNK_BYTES) this.tries.delete(id); // it gets somewhere, however often it breaks off
        this.board.set(id, { sent });
      },
      onDone: (outcome) => {
        if (!this.runs.end(run)) return;
        this.connection.worked();
        this.applyOutcome(id, outcome);
        this.pump();
      },
      onError: ({ message, status }) => {
        if (!this.runs.end(run)) return;
        if (troubleOf(status, message) === 'conflict') {
          this.connection.worked();
          this.clash(id);
          this.pump();
        } else void this.failed([id], status, message).then(() => this.pump());
      },
    });
    this.begin(run);
    upload.start();
  }

  private async sendBatch(group: readonly UploadTask[]): Promise<void> {
    const leader = group[0];
    const files = group.flatMap((task) => this.files.get(task.id) ?? []);
    if (!leader || leader.parent === null || files.length !== group.length) {
      for (const { id, parent } of group) {
        if (this.files.has(id) && parent !== null) this.enqueue(id, true);
        else this.fail(id, LOST);
      }
      return;
    }
    const ids = group.map((task) => task.id);
    const controller = new AbortController();
    const run: Run = { ids, stop: () => controller.abort(), movedAt: Date.now(), patience: Infinity }; // the request watches itself
    this.begin(run);
    let results: UploadOutcome[];
    try {
      results = await this.deps.postBatch(leader.workspace, leader.parent, leader.conflict, files, { signal: controller.signal, ids, onProgress: (sent) => this.runs.has(run) && this.board.update(spreadBytes(group, sent)) });
    } catch (error) {
      if (!this.runs.end(run)) return;
      const { status, message } = detailsOf(error);
      await this.failed(ids, status, message);
      return this.pump();
    }
    if (!this.runs.end(run)) return;
    this.connection.worked();
    ids.forEach((id, i) => this.applyOutcome(id, results[i] ?? { name: '', status: 'error', code: 500 }));
    this.pump();
  }

  // ==========================================================================
  // What came of it
  // ==========================================================================

  /** Records what the server did with a file. */
  private applyOutcome(id: string, outcome: UploadOutcome): void {
    const task = this.board.get(id);
    if (!task || task.status === 'cancelled') return;
    if (outcome.status !== 'error') return this.finish(task, outcome);
    const message = outcome.error ?? '';
    switch (troubleOf(outcome.code ?? 400, message)) {
      case 'conflict':
        return this.clash(id);
      case 'full':
        return this.full([id], message);
      case 'server':
        return this.again(id, message);
      default:
        this.fail(id, failureText(outcome.code, message));
    }
  }

  private finish(task: UploadTask, outcome: UploadOutcome, already = task.conflict !== 'skip'): void {
    const { id, size, rootParent, parent } = task;
    if (outcome.status === 'skipped') this.board.set(id, { status: 'skipped', sent: size, itemId: outcome.item, already });
    else {
      this.board.set(id, { status: 'done', sent: size, itemId: outcome.item, finalName: outcome.name, warning: outcome.warning });
      this.board.touch(rootParent, parent);
    }
    this.letGo(id);
  }

  /** A request failed as a whole. */
  private async failed(ids: readonly string[], status: number | undefined, message: string): Promise<void> {
    if (!this.deps.isOnline()) {
      for (const id of ids) this.board.set(id, { status: 'offline' });
      return;
    }
    switch (troubleOf(status, message)) {
      case 'unreachable': {
        // A file that changed on the disk breaks its request the same way a lost connection does.
        const fine = status === undefined ? await this.dropUnreadable(ids) : [...ids];
        if (fine.length < ids.length) for (const id of fine) this.enqueue(id, true);
        else this.broke(ids);
        return;
      }
      case 'signin':
        for (const id of ids) this.enqueue(id, true);
        return this.connection.block('signin');
      case 'full':
        return this.full(ids, message);
      case 'toobig':
        // Without a message of Drift the refusal comes from a proxy, and the next request would fare no better.
        if (!message) this.batchBytes = Math.max(BATCH_MAX_BYTES / 64, this.batchBytes / 2);
        if (ids.length > 1) return this.split(ids);
        break;
      case 'server':
        if (ids.length > 1) return this.split(ids);
        return ids.forEach((id) => this.again(id, message));
      default:
    }
    for (const id of ids) this.fail(id, failureText(status, message));
  }

  private async dropUnreadable(ids: readonly string[]): Promise<string[]> {
    const fine: string[] = [];
    for (const id of ids) {
      const file = this.files.get(id);
      if (file && (await this.deps.readable(file))) fine.push(id);
      else this.fail(id, UNREADABLE);
    }
    return fine.filter((id) => this.board.get(id)?.status === 'uploading'); // not cancelled or paused meanwhile
  }

  /** The connection broke off under these files: they wait at the front of the line until the server answers. */
  private broke(ids: readonly string[]): void {
    for (const id of ids) this.enqueue(id, true);
    this.connection.trouble(ids);
  }

  /** The server was there when these files broke their request, so one of them may be the reason. */
  private blame(ids: readonly string[]): void {
    for (const id of ids) {
      const count = (this.tries.get(id) ?? 0) + 1;
      this.tries.set(id, count);
      if (count >= TRIES && this.queued(id)) this.fail(id, KEEPS_BREAKING);
      else if (count >= TRIES_BEFORE_ALONE) this.line.limit(id, 1);
    }
  }

  /** Sends the files again in smaller requests, so one bad file ends up failing alone. */
  private split(ids: readonly string[]): void {
    for (const id of ids) {
      this.line.limit(id, Math.max(1, Math.floor(ids.length / 2)));
      this.enqueue(id, true);
    }
  }

  /** The server broke on this file: once more after the others, a few times. */
  private again(id: string, message: string): void {
    const count = (this.tries.get(id) ?? 0) + 1;
    this.tries.set(id, count);
    if (count < SERVER_TRIES) this.enqueue(id);
    else this.fail(id, message || 'The server could not store this file');
  }

  private full(ids: readonly string[], message: string): void {
    for (const id of ids) {
      this.noRoom.add(id);
      this.fail(id, message);
    }
    if (this.line.size > 0 || this.runs.size > 0) this.connection.block('full');
  }

  private fail(id: string, error: string): void {
    this.line.remove(id);
    this.board.set(id, { status: 'failed', error });
  }

  /** The name is taken: the answer given for all conflicts holds, else the user is asked. */
  private clash(id: string): void {
    const choice = useUploadStore.getState().sessionConflict;
    this.board.set(id, { status: 'conflict', sent: 0, error: undefined });
    if (choice && this.board.get(id)?.conflict === 'ask') this.answer([id], choice);
  }

  private answer(ids: readonly string[], choice: Exclude<ConflictMode, 'ask'>): void {
    const again: string[] = [];
    for (const id of ids) {
      const task = this.board.get(id);
      if (task?.status !== 'conflict') continue;
      this.board.set(id, { conflict: choice, sent: 0 });
      if (choice === 'skip') this.finish(task, { name: task.name, status: 'skipped' }, false);
      else {
        again.push(id);
        this.enqueue(id);
      }
    }
    if (again.length > 0) this.copies.amend(again, choice);
  }

  // ==========================================================================
  // User actions
  // ==========================================================================

  /** Pauses everything. What the server has of a big file stays there; small files that were on their way go again. */
  pauseAll(): void {
    useUploadStore.getState().setPaused(true);
    for (const id of this.runs.stopAll()) this.board.set(id, { status: 'paused' });
    this.board.remember();
  }

  /** Goes on after a pause, and tries again now when something else held the uploads. */
  resumeAll(): void {
    useUploadStore.getState().setPaused(false);
    for (const task of this.board.all('paused')) this.enqueue(task.id, true);
    this.board.remember();
    if (this.connection.held === 'full') this.connection.release();
    else {
      void this.connection.probeNow();
      this.pump();
    }
  }

  pauseTask(id: string): void {
    this.pull(id);
    if (this.queued(id) || this.board.get(id)?.status === 'uploading') {
      this.line.remove(id);
      this.board.set(id, { status: 'paused' });
    }
    this.pump();
  }

  resumeTask(id: string): void {
    if (this.board.get(id)?.status !== 'paused') return;
    this.enqueue(id, true);
    this.pump();
  }

  /** Stops a file for good: what the server holds of a big one is deleted. */
  cancelTask(id: string): void {
    this.pull(id, true);
    this.cancel(id);
    this.pump();
  }

  /** Stops everything that has not finished. */
  cancelAll(): void {
    this.runs.stopAll(true);
    for (const task of [...this.board.tasks.values()]) this.cancel(task.id);
    useUploadStore.getState().setPaused(false);
    this.pump();
  }

  private cancel(id: string): void {
    const task = this.board.get(id);
    if (!task || task.status === 'done' || task.status === 'skipped' || task.status === 'cancelled') return;
    this.line.remove(id);
    this.board.set(id, { status: 'cancelled' });
    this.letGo(id);
  }

  /** Takes one file out of the request it is in; the others of a batch go again. */
  private pull(id: string, forGood = false): void {
    for (const other of this.runs.stopWith(id, forGood)) this.enqueue(other, true);
  }

  /** Sends a failed file again from the start. */
  retryTask(id: string): void {
    this.retry([id]);
  }

  retryAll(): void {
    this.retry(this.board.all('failed').map((task) => task.id));
  }

  private retry(ids: readonly string[]): void {
    const again: UploadTask[] = [];
    for (const id of ids) {
      const task = this.board.get(id);
      if (task?.status !== 'failed' || !this.files.has(id)) continue;
      this.tries.delete(id);
      this.noRoom.delete(id);
      this.line.limit(id, null);
      // Its folder may be what was missing, so a file inside a picked folder goes through all of it again.
      if (task.dir !== '' || task.parent === null) {
        this.board.set(id, { status: 'preparing', sent: 0, error: undefined, parent: task.dir === '' ? task.rootParent : null });
        again.push(this.board.get(id) ?? task);
      } else {
        this.board.set(id, { sent: 0, error: undefined });
        this.enqueue(id);
      }
    }
    if (this.connection.held === 'full') this.connection.release();
    if (again.length > 0) void this.preparer.prepare(again);
    this.pump();
  }

  /**
   * Answers a name conflict. `skip` leaves the existing item alone; `suffix` keeps both; `replace` adds a version.
   * With `applyToAll` the choice also settles every other waiting conflict and the ones that arrive later.
   */
  resolveConflict(id: string, choice: Exclude<ConflictMode, 'ask'>, applyToAll = false): void {
    if (applyToAll) useUploadStore.getState().setSessionConflict(choice);
    this.answer(applyToAll ? this.board.all('conflict').map((task) => task.id) : [id], choice);
    this.board.remember();
    this.pump();
  }

  /** Removes finished files from the tray (failed ones stay until they are retried or dismissed). */
  clearFinished(): void {
    this.board.drop([...this.board.tasks.values()].filter((task) => task.status !== 'failed' && FINISHED.has(task.status)).map((task) => task.id));
    useUploadStore.getState().clearFinished();
    this.board.remember();
  }

  /** Gives the failed files up and removes them from the tray. */
  dismissFailed(): void {
    const ids = this.board.all('failed').map((task) => task.id);
    for (const id of ids) this.letGo(id);
    this.board.drop(ids);
    this.board.remember();
  }

  // ==========================================================================
  // Network
  // ==========================================================================

  /** The browser lost the network: what was being sent waits. */
  goOffline(): void {
    for (const id of this.runs.stopAll()) this.board.set(id, { status: 'offline' });
  }

  /** The network is back: everything that waited goes on (a big file from what the server has). */
  goOnline(): void {
    const unprepared: UploadTask[] = [];
    for (const task of this.board.all('offline')) {
      if (this.preparer.isReady(task.id)) this.enqueue(task.id, true);
      else {
        this.board.set(task.id, { status: 'preparing' });
        unprepared.push(task);
      }
    }
    if (this.connection.held === 'server') this.connection.release();
    if (unprepared.length > 0) void this.preparer.prepare(unprepared);
    this.pump();
  }

  /** The user is back at the page, where timers may have slept: see whether the server answers again. */
  wake(): void {
    void this.connection.probeNow();
    this.runs.watch();
  }

  /** The session is valid again. */
  signedIn(): void {
    if (this.connection.held === 'signin') this.connection.release();
  }

  /** Whether closing the page now would lose files, because the browser does not have them yet. */
  wouldLose(): boolean {
    return [...this.board.tasks.values()].some((task) => !FINISHED.has(task.status) && !this.copies.kept(task.id));
  }

  /** Whatever held the uploads is over. */
  private carryOn(): void {
    void this.preparer.carryOn();
    if (this.noRoom.size > 0) this.retry([...this.noRoom]);
    this.pump();
  }

  // ==========================================================================
  // Internals
  // ==========================================================================

  /** Puts a file in the line; at the front when it had its turn before. */
  private enqueue(id: string, front = false): void {
    const task = this.board.get(id);
    if (!task || task.status === 'cancelled' || task.status === 'done' || task.status === 'skipped') return;
    // A batch goes again from its start; a resumable upload tells where it is when it starts.
    this.board.set(id, { status: 'queued', ...(task.mode === 'batch' ? { sent: 0 } : {}) });
    this.line.add(id, front);
  }

  /** The file is done with: stop keeping its bytes on the device and in memory. */
  private letGo(id: string): void {
    this.files.delete(id);
    this.preparer.forget(id);
    this.tries.delete(id);
    this.noRoom.delete(id);
    this.line.limit(id, null);
    this.copies.forget(id);
  }

  /** Sends pending changes to the store now. */
  flush(): void {
    this.board.flush();
  }

  /** Test helper: the status of every task. */
  statuses(): Record<string, TaskStatus> {
    return Object.fromEntries([...this.board.tasks].map(([id, t]) => [id, t.status]));
  }
}

/** The manager of this window. */
export const uploadManager = new UploadManager();
