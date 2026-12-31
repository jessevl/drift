/**
 * @file trayText.ts
 * @description The words in the header of the upload tray: what is going on, how much is left and for how long, and what the upload waits for when it does.
 * Used by: the upload tray.
 */
import { formatBytes } from '@/lib/format';
import type { HoldReason } from '@/stores/uploadStore';
import { formatTimeLeft, isBusy, type UploadSummary } from '@/stores/selectors/uploads';

const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

const HOLD_TEXT: Record<HoldReason, string> = {
  server: 'Drift does not answer. The upload goes on by itself as soon as it does.',
  signin: 'You are signed out. Sign in again to go on.',
  full: 'The storage is full. Delete files, empty the trash, wait a minute and resume.',
};

export function headline(summary: UploadSummary, state: { paused: boolean; hold: HoldReason | null; collecting: boolean }): string {
  const { total, finished, done, skipped, failed, conflicts, running, checking } = summary;
  if (!isBusy(summary)) {
    if (state.collecting) return 'Looking through the files…';
    if (failed > 0) return `${count(failed, 'file', 'files')} did not upload`;
    return done === 0 && skipped > 0 ? 'Nothing new to upload' : `Uploaded ${count(done, 'file', 'files')}`;
  }
  if (conflicts > 0 && running === 0) return conflicts === 1 ? '1 name needs a decision' : `${count(conflicts, 'name', 'names')} need a decision`;
  if (state.paused) return `Paused · ${finished.toLocaleString()} of ${total.toLocaleString()}`;
  if (state.hold) return `Waiting · ${finished.toLocaleString()} of ${total.toLocaleString()}`;
  if (checking > 0 && checking === running) return `Checking ${count(checking, 'file', 'files')}`;
  return `Uploading ${Math.min(finished + 1, total).toLocaleString()} of ${total.toLocaleString()}`;
}

/** The line under the headline: "12 MB left · about 20 min · 3,400 already in Drive". Empty when there is nothing to add. */
export function detailLine(summary: UploadSummary, state: { paused: boolean; hold: HoldReason | null; already: number }, seconds: number | null): string {
  const parts: string[] = [];
  if (isBusy(summary)) {
    if (state.hold && !state.paused) return HOLD_TEXT[state.hold];
    parts.push(`${formatBytes(Math.max(0, summary.bytesTotal - summary.bytesSent))} left`);
    const time = formatTimeLeft(seconds)?.replace(/ left$/, '');
    if (time) parts.push(time === 'a moment' ? time : `about ${time}`);
  } else if (summary.failed > 0 && summary.done > 0) parts.push(`${summary.done.toLocaleString()} uploaded`);
  const kept = summary.skipped - state.already;
  if (state.already > 0) parts.push(`${state.already.toLocaleString()} already in Drive`);
  if (kept > 0) parts.push(`${kept.toLocaleString()} skipped`);
  return parts.join(' · ');
}
