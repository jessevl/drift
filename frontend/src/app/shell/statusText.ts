/**
 * @file statusText.ts
 * @description What the stage's status line says for the views that are not a folder listing: which paths count their own things (and so never show the drive's totals), the text of a plain count, of the Trash (an empty one reads as empty), and the count of the landings of Pages, Whiteboards and Bases (which the docked bar shows beside the section's name, not the status line).
 * Why: Trash showed "3 items · 0 B" counted from the previous view and Search showed the workspace's items. A view either publishes its own text or the line holds back.
 * Used by: AppStageStatus, the breadcrumb (the landings' count) and the system views (Trash, Search, Activity, Duplicates, Shared, Recent, Starred).
 */
import { formatBytes } from '@/lib/format';
import { inDedicatedView } from '@/items/registry';
import type { ItemsSnapshot } from '@/stores/selectors/tree';
import { isVisible } from '@/stores/selectors/tree';

const OWN_PATHS = ['/drive/trash', '/drive/activity', '/drive/duplicates', '/drive/shared', '/drive/recent', '/drive/starred', '/drive/photos', '/drive/smart', '/tasks', '/pages', '/whiteboards', '/bases'];

/** Whether the view at this path reports its own status, so the line must not fall back to the drive's totals. */
export function reportsOwnStatus(pathname: string): boolean {
  return OWN_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

/** "12 results", "1 result"; a `+` after the number when more exist than are loaded. */
export function countText(count: number, one: string, many: string, hasMore = false): string {
  return `${count.toLocaleString()}${hasMore ? '+' : ''} ${count === 1 && !hasMore ? one : many}`;
}

/** The Trash: "Trash is empty", else the items and the size they hold. */
export function trashText(count: number, bytes: number, hasMore: boolean): string {
  if (count === 0) return 'Trash is empty';
  return `${countText(count, 'item', 'items', hasMore)} · ${formatBytes(bytes)}`;
}

const LANDINGS: Record<string, { view: 'pages' | 'whiteboards' | 'bases'; one: string; many: string }> = {
  '/pages': { view: 'pages', one: 'page', many: 'pages' },
  '/whiteboards': { view: 'whiteboards', one: 'board', many: 'boards' },
  '/bases': { view: 'bases', one: 'base', many: 'bases' },
};

/** The count line of the Pages, Whiteboards and Bases landings ("4 boards"), or null for any other path. */
export function landingText(pathname: string, snapshot: ItemsSnapshot): string | null {
  const landing = LANDINGS[pathname.replace(/\/$/, '')];
  if (!landing) return null;
  const count = Object.values(snapshot.byId).filter((item) => isVisible(item) && inDedicatedView(item.type, landing.view)).length;
  return countText(count, landing.one, landing.many);
}
