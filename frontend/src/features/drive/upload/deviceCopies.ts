/**
 * @file deviceCopies.ts
 * @description Keeps what still has to be uploaded on the device (IndexedDB), so a reload or a crash loses nothing: first a note of every picked file, then the files themselves, two at a time and in the order they are sent, while there is room.
 *
 * The notes go first because writing thousands of photos takes minutes: a reload in between then still knows the whole
 * pick, and says which files it could not keep instead of forgetting them.
 * Used by: the upload manager.
 */
import type { UploadTask } from '@/stores/uploadStore';
import type { DriveFileEntry } from '@/sync/uploadQueue';

/** Files above this size are not copied while uploading online: copying them would cost more than it saves. */
export const PERSIST_LIMIT_BYTES = 1024 * 1024 * 1024;
const COPIES_AT_ONCE = 2;
/** Left free for the rest of the app. */
const SPARE_BYTES = 256 * 1024 * 1024;
const FORGET_AFTER_MS = 500;
const PREFIX = 'file:';

export interface CopyDeps {
  /** Notes files without their bytes. */
  note: (entries: readonly DriveFileEntry[]) => Promise<void>;
  /** Stores one file with its bytes. */
  persist: (entry: DriveFileEntry) => Promise<void>;
  unpersist: (ids: readonly string[]) => Promise<void>;
  amend: (ids: readonly string[], changes: { conflict: UploadTask['conflict'] }) => Promise<void>;
  /** Bytes the browser still lets the app store. */
  room: () => Promise<number>;
  isOnline: () => boolean;
}

/** The task id of a stored row. */
export const taskIdOf = (rowId: string): string => (rowId.startsWith(PREFIX) ? rowId.slice(PREFIX.length) : rowId);

export class DeviceCopies {
  private readonly keptIds = new Set<string>();
  private waiting: Array<{ task: UploadTask; file: File; createdAt: number }> = [];
  /** Files that are done with; one may still be waiting for its copy. */
  private readonly gone = new Set<string>();
  /** Writes in progress: a file that finishes first waits for them before its row is deleted, or a reload would send it again. */
  private readonly writing = new Map<string, Promise<void>>();
  private noting: Promise<void> = Promise.resolve();
  private copying = 0;
  private forgotten: string[] = [];
  /** Finished files whose rows may still be there. */
  private readonly leavingIds = new Set<string>();
  private forgetTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly deps: CopyDeps,
    private readonly owner: string,
    /** Records the counts; it runs before rows go and after, so a reload at any moment finds each file in one of the two. */
    private readonly record: () => void = () => undefined,
  ) {}

  /** Whether a reload brings the file back. */
  kept(id: string): boolean {
    return this.keptIds.has(id);
  }

  /** The finished files a reload may still find among the ones that wait. */
  leaving(): string[] {
    return [...this.leavingIds];
  }

  /** The file came from the device: it is there already. */
  known(id: string): void {
    this.keptIds.add(id);
  }

  add(entries: ReadonlyArray<{ task: UploadTask; file: File }>): void {
    const now = Date.now();
    const added = entries.map(({ task, file }, i) => ({ task, file, createdAt: now + i / 1000 }));
    const write = this.deps.note(added.map((entry) => this.entryOf(entry))).catch(() => undefined);
    this.noting = Promise.all([this.noting, write]).then(() => undefined);
    this.waiting.push(...added);
    void write.then(() => this.copyNext());
  }

  /** Resolves when everything added so far is on the device, as far as there is room. */
  async settled(): Promise<void> {
    await this.noting;
    this.copyNext();
    while (this.writing.size > 0) await Promise.all(this.writing.values());
  }

  /** A name conflict was answered: a reload must not ask again. */
  amend(ids: readonly string[], conflict: UploadTask['conflict']): void {
    void this.noting.then(() => this.deps.amend(ids.map((id) => PREFIX + id), { conflict })).catch(() => undefined);
  }

  /** The file is done with: its row goes, shortly and together with others. */
  forget(id: string): void {
    this.gone.add(id);
    this.keptIds.delete(id);
    this.forgotten.push(id);
    this.leavingIds.add(id);
    this.forgetTimer ??= setTimeout(() => {
      const ids = this.forgotten;
      this.forgotten = [];
      this.forgetTimer = null;
      this.record();
      void Promise.all([this.noting, ...ids.map((key) => this.writing.get(key))])
        .then(() => this.deps.unpersist(ids.map((key) => PREFIX + key)))
        .then(() => {
          for (const key of ids) this.leavingIds.delete(key);
          this.record();
        })
        .catch(() => undefined);
    }, FORGET_AFTER_MS);
  }

  private entryOf({ task, file, createdAt }: { task: UploadTask; file: File; createdAt: number }): DriveFileEntry {
    return { id: PREFIX + task.id, workspace: task.workspace, mime: task.mime, name: task.name, size: task.size, modified: file.lastModified, parent: task.rootParent, dir: task.dir, conflict: task.conflict, owner: this.owner, createdAt };
  }

  private copyNext(): void {
    while (this.copying < COPIES_AT_ONCE) {
      const next = this.waiting.shift();
      if (!next) return;
      const { id, size } = next.task;
      if (this.gone.has(id) || (this.deps.isOnline() && size > PERSIST_LIMIT_BYTES)) continue;
      this.copying++;
      const write = this.copy(next)
        .catch(() => undefined) // no room: the upload still runs, it just will not survive a reload
        .finally(() => {
          this.writing.delete(id);
          this.copying--;
          this.copyNext();
        });
      this.writing.set(id, write);
    }
  }

  private async copy(entry: { task: UploadTask; file: File; createdAt: number }): Promise<void> {
    const { id, size } = entry.task;
    if ((await this.deps.room()) - size < SPARE_BYTES || this.gone.has(id)) return;
    await this.deps.persist({ ...this.entryOf(entry), file: entry.file });
    if (!this.gone.has(id)) this.keptIds.add(id);
  }
}
