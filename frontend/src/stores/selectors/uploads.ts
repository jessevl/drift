/**
 * @file uploads.ts
 * @description Pure selectors over the upload tasks: the counts in the tray header, which rows the tray shows, the time left, and the first name conflict that waits for an answer.
 * Used by: the upload tray, the conflict dialog.
 */
import { FINISHED, type UploadTask } from '../uploadStore';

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
  bytesTotal: number;
  bytesSent: number;
}

export function summarize(tasks: readonly UploadTask[]): UploadSummary {
  const out: UploadSummary = { total: tasks.length, finished: 0, done: 0, skipped: 0, failed: 0, conflicts: 0, running: 0, waiting: 0, bytesTotal: 0, bytesSent: 0 };
  for (const task of tasks) {
    if (task.status === 'cancelled') {
      out.total--;
      continue;
    }
    out.bytesTotal += task.size;
    out.bytesSent += Math.min(task.sent, task.size);
    if (FINISHED.has(task.status)) out.finished++;
    switch (task.status) {
      case 'done':
        out.done++;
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
  return tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => task.status !== 'cancelled')
    .sort((a, b) => RANK[a.task.status] - RANK[b.task.status] || a.index - b.index)
    .slice(0, limit)
    .map(({ task }) => task);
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
 * Seconds left from the bytes still to send and the recent speed (bytes per second).
 * Null while the speed is unknown or nothing is being sent.
 */
export function secondsLeft(summary: UploadSummary, bytesPerSecond: number): number | null {
  const remaining = summary.bytesTotal - summary.bytesSent;
  if (remaining <= 0 || bytesPerSecond <= 0) return null;
  return remaining / bytesPerSecond;
}

/** The first task that waits for an answer about its name. */
export function firstConflict(tasks: readonly UploadTask[]): UploadTask | undefined {
  return tasks.find((task) => task.status === 'conflict');
}
