/**
 * @file uploads.test.ts
 * @description Tests the tray selectors: counts, which rows come first, and the time-left text.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { TaskStatus, UploadTask } from '../uploadStore';
import { firstConflict, formatTimeLeft, isBusy, secondsLeft, summarize, trayRows } from './uploads';

function task(id: string, status: TaskStatus, size = 100, sent = 0): UploadTask {
  return { id, workspace: 'w', name: id, rootParent: '', dir: '', parent: '', size, mime: '', mode: 'batch', conflict: 'ask', status, sent };
}

describe('summarize', () => {
  it('counts each state and the bytes', () => {
    const s = summarize([task('a', 'done', 100, 100), task('b', 'uploading', 100, 40), task('c', 'queued'), task('d', 'conflict'), task('e', 'failed'), task('f', 'skipped'), task('g', 'paused'), task('h', 'cancelled')]);
    expect(s).toMatchObject({ total: 7, finished: 3, done: 1, skipped: 1, failed: 1, conflicts: 1, running: 2, waiting: 1, bytesTotal: 700, bytesSent: 140 });
  });

  it('adds the files that finished before a reload, and tells what was sent from what was there already', () => {
    const s = summarize([task('a', 'done', 100, 100), task('b', 'uploading', 100, 40), task('c', 'skipped', 100, 100), task('d', 'preparing')], { done: 30, skipped: 5, bytes: 7000 });
    expect(s).toMatchObject({ total: 39, finished: 37, done: 31, skipped: 6, checking: 1, bytesTotal: 7400, bytesSent: 7240, bytesMoved: 140, filesMoved: 1 });
  });

  it('is busy while anything runs, waits, or needs an answer, but not when only failures remain', () => {
    expect(isBusy(summarize([task('a', 'queued')]))).toBe(true);
    expect(isBusy(summarize([task('a', 'conflict')]))).toBe(true);
    expect(isBusy(summarize([task('a', 'offline')]))).toBe(true);
    expect(isBusy(summarize([task('a', 'done'), task('b', 'failed')]))).toBe(false);
  });
});

describe('trayRows', () => {
  it('shows conflicts and failures before what runs, then what waits, then what finished', () => {
    const rows = trayRows([task('done', 'done'), task('wait', 'queued'), task('run', 'uploading'), task('bad', 'failed'), task('ask', 'conflict'), task('gone', 'cancelled')], 10);
    expect(rows.map((r) => r.id)).toEqual(['ask', 'bad', 'run', 'wait', 'done']);
  });

  it('keeps the order of adding within a group and honours the limit', () => {
    const rows = trayRows([task('1', 'queued'), task('2', 'queued'), task('3', 'queued')], 2);
    expect(rows.map((r) => r.id)).toEqual(['1', '2']);
  });
});

describe('time left', () => {
  it('is the remaining bytes over the speed', () => {
    const s = summarize([task('a', 'uploading', 1000, 200)]);
    expect(secondsLeft(s, 100)).toBe(8);
    expect(secondsLeft(s, 0)).toBeNull();
    expect(secondsLeft(summarize([task('a', 'done', 10, 10)]), 100)).toBeNull();
  });

  it('counts what each file costs besides its bytes, or thousands of tiny ones would seem to take no time', () => {
    expect(secondsLeft(summarize([task('a', 'queued', 0), task('b', 'queued', 0)]), 100, 50)).toBe(1);
  });

  it('is written in seconds, minutes, then hours', () => {
    expect(formatTimeLeft(0.5)).toBe('a moment left');
    expect(formatTimeLeft(38)).toBe('38 s left');
    expect(formatTimeLeft(120)).toBe('2 min left');
    expect(formatTimeLeft(7500)).toBe('2 h 5 min left');
    expect(formatTimeLeft(null)).toBeNull();
  });
});

describe('firstConflict', () => {
  it('finds the oldest waiting conflict', () => {
    expect(firstConflict([task('a', 'done'), task('b', 'conflict'), task('c', 'conflict')])?.id).toBe('b');
    expect(firstConflict([task('a', 'done')])).toBeUndefined();
  });
});
