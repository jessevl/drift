/**
 * @file metaLine.ts
 * @description The line under an item's name in a phone row: the count a folder holds ("3 subpages" for a page with subpages, "12 items" for a folder), how long ago it changed, and the size of a file ("3 subpages · 2 hours ago", "Today · 2.4 MB").
 * Based on docs/design/README.md
 *
 * Used by: PhoneRow, the table rows and the tiles (the name hint).
 */
import { isNativeType } from '@/items/registry';
import type { Item } from '@/items/types';
import { formatBytes, relativeTime } from '@/lib/format';

/**
 * The hint beside a folder's name: "3 subpages" for a page folder that has some (its counter minus the index page), "12 items"
 * for a plain folder that holds some (its direct children), else null. Read from the counters, never counted.
 */
export function nameHint(item: Item): string | null {
  if (item.type !== 'folder') return null;
  if (item.index !== '') return item.nativeCount <= 1 ? null : `${item.nativeCount - 1} ${item.nativeCount === 2 ? 'subpage' : 'subpages'}`;
  return item.childCount > 0 ? `${item.childCount} ${item.childCount === 1 ? 'item' : 'items'}` : null;
}

export function metaLineOf(item: Item, now: number): string {
  const parts: string[] = [];
  const hint = nameHint(item);
  if (hint) parts.push(hint);
  parts.push(relativeTime(item.updated, now));
  if (item.size > 0 && !isNativeType(item.type)) parts.push(formatBytes(item.size));
  return parts.join(' · ');
}
