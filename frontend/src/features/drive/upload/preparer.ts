/**
 * @file preparer.ts
 * @description What happens to files before they are sent: their folders are made, and each folder is asked which of them it has already. Files whose folder could not be made because the server was away are kept for when it is back.
 * Used by: the upload manager.
 */
import { UploadError, type KnownFile } from '@/api/uploadBatch';
import type { UploadTask } from '@/stores/uploadStore';
import { checkAhead } from './checkAhead';
import type { Connection } from './connection';
import { detailsOf, failureText, troubleOf } from './failures';
import { prepareGroups, type UploadTarget } from './prepareGroups';
import type { TaskBoard } from './taskBoard';
import type { UploadDeps } from './uploadDeps';

/** Folders checked at once. */
const CHECKS_AT_ONCE = 4;
/** A folder's small pick below this size is sent straight away: asking first would cost more than it saves. */
const CHECK_FROM_BYTES = 1024 * 1024;
/** While a long check runs, what is new so far is sent this often (ms). */
const PUMP_MS = 250;

interface PreparerParts {
  deps: UploadDeps;
  board: TaskBoard;
  connection: Connection;
  fileOf: (id: string) => File | undefined;
  /** Says what the folder knows about a file that is ready to go. */
  onVerdict: (task: UploadTask, verdict: KnownFile) => void;
  pump: () => void;
}

export class Preparer {
  /** Files whose folder exists and has been asked about them. */
  private readonly ready = new Set<string>();
  private readonly waiting = new Set<string>();

  constructor(private readonly parts: PreparerParts) {}

  isReady(id: string): boolean {
    return this.ready.has(id);
  }

  forget(id: string): void {
    this.ready.delete(id);
    this.waiting.delete(id);
  }

  /** Takes up the files the server was away for. */
  async carryOn(): Promise<void> {
    const tasks = [...this.waiting].flatMap((id) => this.preparing(id) ?? []);
    this.waiting.clear();
    if (tasks.length > 0) await this.prepare(tasks);
  }

  async prepare(tasks: readonly UploadTask[], extra?: { dirs: readonly string[]; target: UploadTarget }): Promise<void> {
    const { board, deps } = this.parts;
    for (const group of prepareGroups(tasks, extra)) {
      let folders: Record<string, string>;
      try {
        if (!(await deps.folderReady(group.parent))) throw new UploadError('The folder is not on the server yet');
        folders = await group.ensure(deps.ensureFolders);
      } catch (error) {
        this.failed(group.tasks, error);
        continue;
      }
      const byFolder = new Map<string, UploadTask[]>();
      for (const task of group.tasks) {
        const parent = task.dir === '' ? task.rootParent : folders[task.dir];
        if (!this.preparing(task.id)) continue;
        if (parent === undefined) {
          board.set(task.id, { status: 'failed', error: 'The folder could not be created' });
          continue;
        }
        board.set(task.id, { parent });
        const members = byFolder.get(parent);
        if (members) members.push(task);
        else byFolder.set(parent, [task]);
      }
      const left = [...byFolder];
      await Promise.all(
        Array.from({ length: Math.min(CHECKS_AT_ONCE, left.length) }, async () => {
          for (let next = left.shift(); next; next = left.shift()) await this.check(group.workspace, next[0], next[1]);
        }),
      );
    }
    this.parts.pump();
  }

  private preparing(id: string): UploadTask | undefined {
    const task = this.parts.board.get(id);
    return task?.status === 'preparing' ? task : undefined;
  }

  private failed(tasks: readonly UploadTask[], error: unknown): void {
    const { board, connection, deps } = this.parts;
    const { status, message } = detailsOf(error);
    const trouble = troubleOf(status, message);
    const online = deps.isOnline();
    for (const { id } of tasks) {
      if (!this.preparing(id)) continue;
      if (!online) board.set(id, { status: 'offline' });
      else if (trouble === 'unreachable' || trouble === 'signin') this.waiting.add(id);
      else board.set(id, { status: 'failed', error: failureText(status, message) });
    }
    if (!online) return;
    if (trouble === 'unreachable') connection.trouble([]);
    else if (trouble === 'signin') connection.block('signin');
  }

  private async check(workspace: string, parent: string, tasks: readonly UploadTask[]): Promise<void> {
    const { deps, fileOf, onVerdict, pump } = this.parts;
    const answered = new Set<string>();
    const settle = (id: string, verdict: KnownFile) => {
      answered.add(id);
      const task = this.preparing(id);
      if (!task) return; // cancelled in the meantime
      this.ready.add(id);
      onVerdict(task, verdict);
    };
    if (tasks.reduce((sum, task) => sum + task.size, 0) >= CHECK_FROM_BYTES) {
      const candidates = tasks.flatMap(({ id }) => {
        const file = fileOf(id);
        return file ? [{ id, file }] : [];
      });
      let pumped = Date.now();
      await checkAhead(deps, workspace, parent, candidates, (id, verdict) => {
        settle(id, verdict);
        if (Date.now() - pumped < PUMP_MS) return;
        pumped = Date.now();
        pump();
      }).catch(() => undefined); // the server still compares each file when it arrives
    }
    for (const { id } of tasks) if (!answered.has(id)) settle(id, { state: 'new' });
  }
}
