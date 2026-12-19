/**
 * @file versionScrub.test.ts
 * @description Tests the version scrubber's stops, captions and as-of copy, the restore question and the file after a restore.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { FileVersion } from '@/api/versionsApi';
import { makeItem } from '@/test-utils/items';
import { itemAsOf, restoredItem, scrubStops, stopCaption, stopPercent, type VersionStop } from './versionScrub';

const version = (id: string, created: string, over: Partial<FileVersion> = {}): FileVersion => ({
  id, created, size: 10, mime: 'text/plain', label: '', createdBy: 'u', createdByName: 'Mila', sha: id, current: false, ...over,
});
const NEWEST_FIRST = [version('v3', '2026-10-18 09:00:00.000Z', { current: true }), version('v2', '2026-09-18 09:00:00.000Z'), version('v1', '2025-09-02 09:00:00.000Z')];
const NOW = Date.parse('2026-10-18T12:00:00Z');

describe('scrubStops', () => {
  it('runs from the oldest to the newest and numbers from 1', () => {
    const stops = scrubStops(NEWEST_FIRST);
    expect(stops.map((s) => [s.number, s.version.id])).toEqual([[1, 'v1'], [2, 'v2'], [3, 'v3']]);
  });
});

describe('stopPercent', () => {
  it('spaces stops evenly across the track', () => {
    expect([0, 1, 2].map((i) => stopPercent(i, 3))).toEqual([0, 50, 100]);
    expect(stopPercent(0, 1)).toBe(100);
  });
});

describe('stopCaption', () => {
  const stops = scrubStops(NEWEST_FIRST);
  const stop = (index: number) => (stops[index] as VersionStop);
  it('names the newest as today with its author', () => {
    expect(stopCaption(stop(2), true, NOW)).toBe('v3 · today, Mila');
  });
  it('gives older versions a date, with the year when it differs', () => {
    expect(stopCaption(stop(1), false, NOW)).toBe('v2 · 18 Sep');
    expect(stopCaption(stop(0), false, NOW)).toBe('v1 · 2 Sep 2025');
  });
});

describe('itemAsOf', () => {
  it('points the copy at the version without touching the original', () => {
    const item = makeItem({ id: 'f', type: 'file', currentVersion: 'v3', mime: 'image/png', size: 99 });
    const old = itemAsOf(item, version('v1', '2025-09-02 09:00:00.000Z', { mime: 'image/jpeg', size: 5 }));
    expect(old).toMatchObject({ currentVersion: 'v1', mime: 'image/jpeg', size: 5, thumbs: null });
    expect(item.currentVersion).toBe('v3');
  });
});

describe('restore', () => {
  it('shows the file at the version the restore made current', () => {
    const item = makeItem({ id: 'f', type: 'file', currentVersion: 'v3' });
    const list = [version('v4', '2026-11-11 09:00:00.000Z', { current: true, size: 7 }), version('v3', '2026-10-01 09:00:00.000Z')];
    expect(restoredItem(item, list)).toMatchObject({ currentVersion: 'v4', size: 7 });
    expect(restoredItem(item, [])).toBe(item);
  });
});
