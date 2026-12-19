/**
 * @file versionScrub.ts
 * @description The pure parts of the version scrubber: the versions as stops from oldest to newest, a stop's caption ("v3 · today, Mila", "v1 · 2 Sep"), where a stop sits on the track, the copy of a file as of one of its versions, the question before a restore and the file after it.
 * Used by: VersionScrubber and the Versions tab's Preview.
 */
import type { FileVersion } from '@/api/versionsApi';
import type { Item } from '@/items/types';
import { parseTime } from '@/lib/format';

// Spelled out, because locale data differs on the short form of September.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface VersionStop {
  version: FileVersion;
  /** 1 for the oldest version. */
  number: number;
}

/** The API lists versions newest first; the scrubber runs oldest to newest, like time. */
export function scrubStops(newestFirst: readonly FileVersion[]): VersionStop[] {
  return newestFirst.map((version, index) => ({ version, number: newestFirst.length - index })).reverse();
}

/** Where a stop sits on the track, 0 to 100. Stops are spaced evenly: versions made minutes apart must not pile up. */
export function stopPercent(index: number, count: number): number {
  return count <= 1 ? 100 : (index / (count - 1)) * 100;
}

/** "v3 · today, Mila" for the newest version, "v1 · 2 Sep" for the others. `now` is a parameter so tests can fix the clock. */
export function stopCaption(stop: VersionStop, newest: boolean, now: number = Date.now()): string {
  const time = parseTime(stop.version.created);
  const at = new Date(time);
  const today = new Date(now);
  let when = '';
  if (!Number.isNaN(time)) {
    when =
      at.toDateString() === today.toDateString()
        ? 'today'
        : `${at.getDate()} ${MONTHS[at.getMonth()]}${at.getFullYear() === today.getFullYear() ? '' : ` ${at.getFullYear()}`}`;
  }
  const who = newest && stop.version.createdByName ? `, ${stop.version.createdByName}` : '';
  return `v${stop.number}${when ? ` · ${when}` : ''}${who}`;
}

/** A copy of the file whose current version is `version`, which is what the viewers show. */
export function itemAsOf(item: Item, version: FileVersion): Item {
  return { ...item, currentVersion: version.id, mime: version.mime || item.mime, size: version.size, thumbs: null };
}

/** The file after a restore: its current version is the one the server just added (the list's `current`, else its newest). */
export function restoredItem(item: Item, newestFirst: readonly FileVersion[]): Item {
  const current = newestFirst.find((version) => version.current) ?? newestFirst[0];
  return current ? itemAsOf(item, current) : item;
}
