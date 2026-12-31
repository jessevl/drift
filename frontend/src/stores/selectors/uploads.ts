/**
 * @file uploads.ts
 * @description Pure selectors over the upload tasks: the counts in the tray header, which rows the tray shows, the time left, and the first name conflict that waits for an answer.
 * Used by: the upload tray, the conflict dialog.
 */
import { FINISHED, NOTHING_EARLIER, type EarlierUploads, type UploadTask } from '../uploadStore';

export interface UploadSummary {
  total: number;
  /** Done, skipped, failed or cancelled. */
  finished: number;
  done: number;
  skipped: number;
  failed: number;
  conflicts: number;
  /** Files being sent or waiting to be sent. */
  running: number;
  /** Paused by the user or waiting for the network. */
  waiting: number;
  /** Files whose folder is being asked about them. */
  checking: number;
  bytesTotal: number;
  bytesSent: number;
  /** What really went over the line since the page was opened: files that were there already moved nothing. */
  bytesMoved: number;
  filesMoved: number;
}

/** The counts of the upload; `earlier` holds the files that finished before the page was reloaded. */
export function summarize(tasks: readonly UploadTask[], earlier: EarlierUploads = NOTHING_EARLIER): UploadSummary {
  const { done, skipped, bytes } = earlier;
  const before = done + skipped;
  const out: UploadSummary = { total: before + tasks.length, finished: before, done, skipped, failed: 0, conflicts: 0, running: 0, waiting: 0, checking: 0, bytesTotal: bytes, bytesSent: bytes, bytesMoved: 0, filesMoved: 0 };
  for (const task of tasks) {
    if (task.status === 'cancelled') {
      out.total--;
      continue;
    }
    out.bytesTotal += task.size;
    out.bytesSent += Math.min(task.sent, task.size);
    if (task.status !== 'skipped' && !task.arrived) out.bytesMoved += Math.min(task.sent, task.size);
    if (FINISHED.has(task.status)) out.finished++;
    switch (task.status) {
      case 'done':
        out.done++;
        if (!task.arrived) out.filesMoved++;
        break;
      case 'skipped':
        out.skipped++;
        break;
      case 'failed':
        out.failed++;
        break;
      case 'conflict':
        out.conflicts++;
        break;
      case 'paused':
      case 'offline':
        out.waiting++;
        break;
      case 'preparing':
        out.checking++;
        out.running++;
        break;
      default:
        out.running++;
    }
  }
  return out;
}

/** Whether anything is still moving or waiting for the user. */
export function isBusy(summary: UploadSummary): boolean {
  return summary.running > 0 || summary.waiting > 0 || summary.conflicts > 0;
}

/** How important a row is to see: conflicts and failures first, then what is being sent, then what waits, then what finished. */
const RANK: Record<UploadTask['status'], number> = {
  conflict: 0,
  failed: 1,
  uploading: 2,
  paused: 3,
  offline: 3,
  queued: 4,
  preparing: 4,
  done: 5,
  skipped: 5,
  cancelled: 6,
};

/** The rows the tray shows: at most `limit`, most relevant first, each group in the order the files were added. */
export function trayRows(tasks: readonly UploadTask[], limit: number): UploadTask[] {
  // Buckets instead of a sort: this runs several times a second over thousands of files.
  const buckets: UploadTask[][] = [];
  for (const task of tasks) {
    if (task.status === 'cancelled') continue;
    const bucket = (buckets[RANK[task.status]] ??= []);
    if (bucket.length < limit) bucket.push(task);
  }
  return buckets.flat().slice(0, limit);
}

/** "38 s left", "2 min left", "1 h 5 min left"; null when it cannot be told yet. */
export function formatTimeLeft(seconds: number | null): string | null {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 1.5) return 'a moment left';
  if (seconds < 90) return `${Math.round(seconds)} s left`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min left`;
}

/**
 * Seconds left from what is still to send and the recent speed (per second).
 * `perFile` is what a file costs besides its bytes, in bytes: with thousands of tiny ones the requests take the time, not the data.
 * Null while the speed is unknown or nothing is being sent.
 */
export function secondsLeft(summary: UploadSummary, speed: number, perFile = 0): number | null {
  const remaining = summary.bytesTotal - summary.bytesSent + (summary.total - summary.finished) * perFile;
  if (remaining <= 0 || speed <= 0) return null;
  return remaining / speed;
}

/** The first task that waits for an answer about its name. */
export function firstConflict(tasks: readonly UploadTask[]): UploadTask | undefined {
  return tasks.find((task) => task.status === 'conflict');
}
