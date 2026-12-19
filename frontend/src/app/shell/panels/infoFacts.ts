/**
 * @file infoFacts.ts
 * @description The small facts of an item the Info panel names: the folder it lives in (from what the device knows), how big it is ("12 items", "412 KB"), and for a photo or video when it was taken, the map of that day and its pixel size.
 * Used by: InfoPanel, InfoPhoto.
 */
import { folderHref, hrefOf } from '@/items/hrefs';
import { asListed } from '@/items/pageFolders';
import { isContainerType, withoutNativeExtension } from '@/items/registry';
import type { Item } from '@/items/types';
import { countLabel, formatBytes } from '@/lib/format';
import { MAP_HREF } from '@/lib/photosZoom';
import { useItemsStore } from '@/stores/itemsStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';

/** The folder an item lives in, named from what the device knows. A context line, so a native extension is left off ("Pages", "The slow web (essay)", not "...(essay).dpages"). */
export function useParentFolder(item: Item): { name: string; href: string } | null {
  const parent = useItemsStore((s) => (item.parent ? s.byId[item.parent] : undefined));
  const visited = useVisitedFoldersStore((s) => (item.parent ? s.byId[item.parent] : undefined));
  if (item.parent === '') return { name: 'Drive', href: '/drive' };
  const folder = parent ?? visited;
  if (!folder) return null;
  return { name: withoutNativeExtension(asListed(folder).name), href: folder.index ? hrefOf(folder) : folderHref(folder.id) };
}

export function sizeLabel(item: Item): string | null {
  if (isContainerType(item.type)) {
    const count = item.nativeCount + item.lazyCount;
    return count > 0 ? countLabel(count) : null;
  }
  return item.size > 0 ? formatBytes(item.size) : null;
}

// Spelled out, because locale data differs on the short forms.
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** Whether the item is a photo or a video, the items the Photo section speaks of. */
export function isMedia(item: Pick<Item, 'type' | 'mime'>): boolean {
  return item.type === 'file' && (item.mime.startsWith('image/') || item.mime.startsWith('video/'));
}

/**
 * The wall-clock parts of when a photo was taken: the local capture time where the photo endpoints sent it, else the
 * clock of `takenAt` as written. That is right while the offset is unknown (the server then stores the camera's wall
 * clock labelled UTC) and matches the day the timeline files the photo under. Null without a date.
 */
function takenParts(item: Pick<Item, 'takenAt' | 'takenLocal'>): { y: number; m: number; d: number; h: number; min: number; day: number } | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(item.takenLocal || item.takenAt);
  if (!parts) return null;
  const [y, m, d, h, min] = parts.slice(1).map(Number) as [number, number, number, number, number];
  return { y, m: m - 1, d, h, min, day: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

/** "Mon 12 Oct 2026, 17:10": when a photo or video was taken; null when it has no capture date. */
export function takenLabel(item: Pick<Item, 'takenAt' | 'takenLocal'>): string | null {
  const t = takenParts(item);
  return t ? `${DAYS[t.day]} ${t.d} ${MONTHS[t.m]} ${t.y}, ${t.h}:${pad(t.min)}` : null;
}

/** "12 Sep 2026": the day a photo or video was taken, for Quick Look's title; null without a capture date. */
export function takenDayLabel(item: Pick<Item, 'takenAt' | 'takenLocal'>): string | null {
  const t = takenParts(item);
  return t ? `${t.d} ${MONTHS[t.m]} ${t.y}` : null;
}

/** The map of Photos for the day the photo was taken (the map takes a date range), or null without a date. */
export function mapHrefOfDay(item: Pick<Item, 'takenAt' | 'takenLocal'>): string | null {
  const t = takenParts(item);
  if (!t) return null;
  const next = new Date(Date.UTC(t.y, t.m, t.d + 1));
  const day = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
  return `${MAP_HREF}?from=${day(t.y, t.m, t.d)}&to=${day(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate())}`;
}

/** "4000 × 3000" from `meta.width` and `meta.height`; null when unknown. */
export function dimensionsLabel(meta: unknown): string | null {
  if (typeof meta !== 'object' || meta === null) return null;
  const { width, height } = meta as { width?: unknown; height?: unknown };
  return typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0 ? `${width} × ${height}` : null;
}
