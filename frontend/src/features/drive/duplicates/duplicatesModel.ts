/**
 * @file duplicatesModel.ts
 * @description The words of the Duplicates view: a copy's facts line ("4032 × 3024 · HEIC · 2.9 MB"), what else is worth knowing about it ("in 2 albums · favorite", "no date or place"), the title and subtitle of a group, the shots-in-seconds line of the Similar tab, and the status line ("31 groups · 2.3 GB can be freed").
 * Used by: DuplicatesView and its group cards.
 */
import type { DuplicateKind, DuplicateSummary, PhotoFacts } from '@/api/browseApi';
import type { Item } from '@/items/types';
import { countLabel, formatBytes } from '@/lib/format';

/** The format of a file as people name it: "HEIC", "JPEG". */
export function formatName(mime: string): string {
  const sub = mime.split('/')[1] ?? '';
  const known: Record<string, string> = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP', heic: 'HEIC', heif: 'HEIF', avif: 'AVIF', gif: 'GIF', tiff: 'TIFF' };
  return known[sub] ?? (sub.replace(/^x-/, '').toUpperCase() || 'File');
}

function dimensionsOf(item: Item): string {
  const meta = item.meta;
  if (typeof meta !== 'object' || meta === null) return '';
  const { width, height } = meta as { width?: unknown; height?: unknown };
  return typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0 ? `${width} × ${height}` : '';
}

/** "4032 × 3024 · HEIC · 2.9 MB". */
export function copyFacts(item: Item): string {
  return [dimensionsOf(item), formatName(item.mime), item.size > 0 ? formatBytes(item.size) : ''].filter(Boolean).join(' · ');
}

/** "In 2 albums · favorite", or what the copy lacks ("No date or place"). Empty when there is nothing to add. */
export function copyExtra(facts: PhotoFacts | undefined): string {
  if (!facts) return '';
  const parts: string[] = [];
  if (facts.albums > 0) parts.push(`In ${countLabel(facts.albums, 'album', 'albums')}`);
  if (facts.favorite) parts.push('Favorite');
  if (!facts.date && !facts.gps) parts.push('No date or place');
  else if (!facts.gps) parts.push('No place');
  else if (!facts.date) parts.push('No date');
  const text = parts.join(' · ');
  return text;
}

/** "Same photo · 3 files". */
export function sameTitle(count: number): string {
  return `Same photo · ${count} files`;
}

/** "Saturday 8 November, 14:02" from a database time (local wall clock). */
export function momentLabel(local: string): string {
  const [date, time] = local.split(' ');
  const day = date ? new Date(`${date}T12:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime())) return '';
  const label = day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  return time ? `${label}, ${time.slice(0, 5)}` : label;
}

/** "5 shots in 4 seconds" for the members of a similar group (their capture times, any order). */
export function shotsTitle(items: readonly Pick<Item, 'takenLocal' | 'takenAt'>[]): string {
  const times = items.map((i) => Date.parse(`${(i.takenLocal || i.takenAt).replace(' ', 'T')}`)).filter((t) => !Number.isNaN(t));
  const span = times.length > 1 ? Math.round((Math.max(...times) - Math.min(...times)) / 1000) : 0;
  const seconds = span === 1 ? '1 second' : `${span} seconds`;
  return `${items.length} shots in ${seconds}`;
}

/** The status line: "31 groups · 2.3 GB can be freed" (nothing to free is left out). On the Identical tab the space is left
 * out too: its copies share one stored copy, and the tab's note says keeping one frees nothing, so a figure there reads as a contradiction. */
export function statusLine(summary: DuplicateSummary | null, shown?: DuplicateKind | null): string | null {
  if (!summary) return null;
  const groups = summary.identical.groups + summary.same.groups + summary.similar.groups;
  const bytes = summary.same.bytes + summary.similar.bytes;
  const more = summary.capped ? '+' : '';
  const base = `${groups.toLocaleString()}${more} ${groups === 1 && !more ? 'group' : 'groups'}`;
  return bytes > 0 && shown !== 'identical' ? `${base} · ${formatBytes(bytes)} can be freed` : base;
}

/** width / height from `meta`, or 4 / 3 until the server knows the size. */
export function aspectRatioOf(item: Item): number {
  const meta = item.meta;
  if (typeof meta === 'object' && meta !== null) {
    const { width, height } = meta as { width?: unknown; height?: unknown };
    if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) return Math.min(2.5, Math.max(0.5, width / height));
  }
  return 4 / 3;
}
