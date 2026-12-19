/**
 * @file versionFormat.ts
 * @description Words and numbers for a page's version list: the time of a snapshot ("Today 14:02", "Yesterday 09:15", "12 Oct"), the net change of characters from the neighbouring snapshot, and the nearest snapshot to a point in time.
 * Used by: PageVersionsTab, the preview bar, the restore banner, the activity tab (link to the closest snapshot).
 */
import { versionStamp } from '@/items/versionWords';
import { formatBytes, parseTime } from '@/lib/format';
import type { PageVersion } from '@/api/pageVersionsApi';

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "Today 14:02", "Yesterday 09:15", "12 Oct, 14:02" this year, "12 Oct 2025" before. `now` is injectable for tests. */
export function versionTime(iso: string, now: number = Date.now()): string {
  const at = new Date(parseTime(iso));
  if (Number.isNaN(at.getTime())) return '';
  const current = new Date(now);
  const day = startOfDay(at);
  if (day === startOfDay(current)) return `Today ${clock(at)}`;
  // Calendar arithmetic, not 24 hours: a daylight-saving day is 23 or 25 hours long.
  if (day === new Date(current.getFullYear(), current.getMonth(), current.getDate() - 1).getTime()) return `Yesterday ${clock(at)}`;
  const date = `${at.getDate()} ${MONTHS[at.getMonth()] ?? ''}`;
  return at.getFullYear() === new Date(now).getFullYear() ? `${date}, ${clock(at)}` : `${date} ${at.getFullYear()}`;
}

/** The clock time of a moment, "14:02". */
export function versionClock(iso: string): string {
  const at = new Date(parseTime(iso));
  return Number.isNaN(at.getTime()) ? '' : clock(at);
}

/** What a version is called in a sentence: its label, or its time. */
export function versionName(version: Pick<PageVersion, 'label' | 'created'>): string {
  return version.label !== '' ? version.label : versionStamp(version.created);
}

/**
 * The net change of characters of each version against the next older one. `versions` is newest first, as the server
 * returns it; the oldest has no neighbour and no entry.
 */
export function textDeltas(versions: readonly Pick<PageVersion, 'id' | 'textLen'>[]): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i + 1 < versions.length; i++) {
    const newer = versions[i];
    const older = versions[i + 1];
    if (newer && older) out.set(newer.id, newer.textLen - older.textLen);
  }
  return out;
}

/** "+120 chars", "−30 chars", "+1 char", or "No text change". */
export function formatDelta(delta: number): string {
  if (delta === 0) return 'No text change';
  const n = Math.abs(delta);
  return `${delta > 0 ? '+' : '−'}${n} ${n === 1 ? 'char' : 'chars'}`;
}

/**
 * The list as the page shows it, and what its Current row says about itself. The current row's time is the page's last save; a snapshot taken or named afterwards (Save version) is of that same state and can be newer, which put an older "Current" above a newer snapshot. The row takes the newest snapshot's time then, and says it is the same as that snapshot; once the page was saved again it says how much the text changed since it.
 */
export function withCurrentRow(versions: readonly PageVersion[]): { versions: PageVersion[]; note: string } {
  const [current, base] = versions;
  if (!current?.current || !base) return { versions: [...versions], note: '' };
  const since = base.label !== '' ? `“${base.label}”` : versionClock(base.created);
  const unchanged = parseTime(current.created) < parseTime(base.created);
  const delta = current.textLen - base.textLen;
  const note = unchanged ? `Same as ${since}` : delta === 0 ? `Edited since ${since}` : `${formatDelta(delta)} since ${since}`;
  return { versions: [unchanged ? { ...current, created: base.created } : current, ...versions.slice(1)], note };
}

/** The snapshot whose time is closest to `iso` (activity rows link to the version nearest the end of a session). */
export function closestVersion(versions: readonly PageVersion[], iso: string): PageVersion | null {
  const target = parseTime(iso);
  let best: PageVersion | null = null;
  let bestGap = Infinity;
  for (const version of versions) {
    if (version.current) continue;
    const gap = Math.abs(parseTime(version.created) - target);
    if (gap < bestGap) {
      best = version;
      bestGap = gap;
    }
  }
  return best;
}

/** The snapshots of a page, oldest first (the current row is not a stop: "Back to current" is). */
export function stopsOf(versions: readonly PageVersion[]): PageVersion[] {
  return versions.filter((v) => !v.current).reverse();
}

/** The heading of a day in the full Versions page: "Today", "Yesterday", "12 Oct" this year, "12 Oct 2025" before. */
export function dayHeading(iso: string, now: number = Date.now()): string {
  const at = new Date(parseTime(iso));
  if (Number.isNaN(at.getTime())) return '';
  const current = new Date(now);
  const day = startOfDay(at);
  if (day === startOfDay(current)) return 'Today';
  if (day === new Date(current.getFullYear(), current.getMonth(), current.getDate() - 1).getTime()) return 'Yesterday';
  const date = `${at.getDate()} ${MONTHS[at.getMonth()] ?? ''}`;
  return at.getFullYear() === current.getFullYear() ? date : `${date} ${at.getFullYear()}`;
}

/** Versions (newest first, as the server lists them) in runs of one calendar day, each run under its heading. */
export function groupByDay<T extends { created: string }>(versions: readonly T[], now: number = Date.now()): Array<{ heading: string; versions: T[] }> {
  const groups: Array<{ heading: string; versions: T[] }> = [];
  let lastDay = -1;
  for (const version of versions) {
    const at = new Date(parseTime(version.created));
    const day = Number.isNaN(at.getTime()) ? -1 : startOfDay(at);
    const last = groups.at(-1);
    if (last && day === lastDay) last.versions.push(version);
    else groups.push({ heading: dayHeading(version.created, now), versions: [version] });
    lastDay = day;
  }
  return groups;
}

/** "+12 B", "−1.2 KB" or "Same size": how a file's size changed against the version before it. */
export function sizeChange(bytes: number): string {
  if (bytes === 0) return 'Same size';
  return `${bytes > 0 ? '+' : '−'}${formatBytes(Math.abs(bytes))}`;
}

/** "9 Dec 2026, 18:30": the exact moment, for a tooltip. */
export function exactTime(iso: string): string {
  const at = new Date(parseTime(iso));
  return Number.isNaN(at.getTime()) ? '' : `${at.getDate()} ${MONTHS[at.getMonth()] ?? ''} ${at.getFullYear()}, ${clock(at)}`;
}
