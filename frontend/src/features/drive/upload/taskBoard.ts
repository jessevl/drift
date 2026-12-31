/**
 * @file taskBoard.ts
 * @description The upload manager's tasks: the truth about every file, a copy of it for the interface (sent in batches, so thousands of tiny files do not re-render the tray thousands of times), the listings to reload, and the numbers that outlive a reload.
 * Used by: the upload manager.
 */
import { BATCH_FILE_LIMIT } from '@/api/uploadsApi';
import { useDriveStore } from '@/stores/driveStore';
import { useUploadStore, type UploadTask } from '@/stores/uploadStore';
import type { SessionRecord, UploadSession } from './uploadSession';

/** How often task changes reach the store (ms); a big upload has more rows to go through each time. */
const FLUSH_MS = 100;
const BIG_FLUSH_MS = 400;
const BIG_UPLOAD = 1000;
/** How long changed folders wait before their listings reload (ms). Realtime announces them too; this covers a tab whose subscription was not up yet. */
const REFRESH_MS = 1000;

/** A file that has just been picked, or that the device kept. */
export function newTask(from: Pick<UploadTask, 'id' | 'workspace' | 'name' | 'dir' | 'size' | 'mime' | 'conflict'> & { parent: string }, online: boolean): UploadTask {
  const { id, workspace, name, parent, dir, size, mime, conflict } = from;
  return { id, workspace, name, rootParent: parent, dir, parent: dir === '' ? parent : null, size, mime, mode: size < BATCH_FILE_LIMIT ? 'batch' : 'tus', conflict, status: online ? 'preparing' : 'offline', sent: 0 };
}

/** How much of each file of a batch has gone out: they leave one after the other. */
export function spreadBytes(group: ReadonlyArray<Pick<UploadTask, 'id' | 'size'>>, sent: number): Array<[string, { sent: number }]> {
  let left = sent;
  return group.map(({ id, size }) => {
    const mine = Math.min(size, Math.max(0, left));
    left -= size;
    return [id, { sent: mine }];
  });
}

export class TaskBoard {
  readonly tasks = new Map<string, UploadTask>();
  private dirty = new Map<string, Partial<UploadTask>>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private touched = new Set<string>();
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly session: Pick<UploadSession, 'save' | 'clear'>,
    /** Finished files the device may still list. */
    private readonly leaving: () => string[] = () => [],
  ) {}

  get(id: string): UploadTask | undefined {
    return this.tasks.get(id);
  }

  all(status: UploadTask['status']): UploadTask[] {
    return [...this.tasks.values()].filter((task) => task.status === status);
  }

  add(added: UploadTask[]): void {
    for (const task of added) this.tasks.set(task.id, task);
    useUploadStore.getState().add(added);
  }

  /** Applies a change at once here and schedules it for the store. */
  set(id: string, changes: Partial<UploadTask>): void {
    const task = this.tasks.get(id);
    if (!task) return;
    this.tasks.set(id, { ...task, ...changes });
    this.dirty.set(id, { ...this.dirty.get(id), ...changes });
    this.flushTimer ??= setTimeout(() => this.flush(), this.tasks.size > BIG_UPLOAD ? BIG_FLUSH_MS : FLUSH_MS);
  }

  /** Sends pending changes to the store now. */
  flush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    if (this.dirty.size === 0) return;
    const updates = Object.fromEntries(this.dirty);
    this.dirty = new Map();
    useUploadStore.getState().patch(updates);
    this.remember();
  }

  /** Applies changes, leaving out those that change nothing. */
  update(changes: ReadonlyArray<readonly [string, { sent: number }]>): void {
    for (const [id, change] of changes) if (this.tasks.get(id)?.sent !== change.sent) this.set(id, change);
  }

  /** The files the browser had lost that are among the ones just picked. */
  lostAmong(added: readonly UploadTask[]): string[] {
    const lost = [...this.tasks.values()].filter((task) => task.lost);
    if (lost.length === 0) return [];
    const key = (task: UploadTask) => JSON.stringify([task.workspace, task.rootParent, task.dir, task.name, task.size]);
    const picked = new Set(added.map(key));
    return lost.filter((task) => picked.has(key(task))).map((task) => task.id);
  }

  drop(ids: readonly string[]): void {
    if (ids.length === 0) return;
    this.flush(); // the store must know the final statuses before it drops them
    for (const id of ids) this.tasks.delete(id);
    useUploadStore.getState().remove(ids);
  }

  /** Goes on with what a page that is gone had recorded. */
  adopt(before: SessionRecord): void {
    const { earlier, setEarlier, setPaused, setSessionConflict } = useUploadStore.getState();
    setEarlier({ done: earlier.done + before.done, skipped: earlier.skipped + before.skipped, bytes: earlier.bytes + before.bytes });
    if (before.paused) setPaused(true);
    if (before.conflict) setSessionConflict(before.conflict);
  }

  /** Records what a reload should still know: the counts, the pause and the answer for all conflicts. */
  remember(): void {
    const { earlier, paused, sessionConflict } = useUploadStore.getState();
    const sum = { ...earlier };
    const over = this.leaving();
    let open = over.length > 0;
    for (const task of this.tasks.values()) {
      if (task.status === 'done') sum.done++;
      else if (task.status === 'skipped') sum.skipped++;
      else {
        if (task.status !== 'cancelled') open = true;
        continue;
      }
      sum.bytes += task.size;
    }
    if (open) this.session.save({ ...sum, paused, conflict: sessionConflict, over });
    else this.session.clear();
  }

  /** Remembers folders whose listings changed and reloads them shortly, once per interval however many files arrive. */
  touch(...folders: Array<string | null>): void {
    for (const folder of folders) if (folder !== null) this.touched.add(folder);
    this.refreshTimer ??= setTimeout(() => this.refresh(), REFRESH_MS);
  }

  refresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
    const folders = [...this.touched];
    this.touched.clear();
    for (const folder of folders) useDriveStore.getState().invalidate(folder);
  }
}
