/**
 * @file starred.ts
 * @description The starred items of one dedicated view (the Pages pane's Starred section), newest name order, from the synced items and the user's star marks.
 * Used by: the Pages pane.
 */
import { inDedicatedView } from '@/items/registry';
import type { Item } from '@/items/types';
import type { ItemsSnapshot } from './tree';

/** Starred, undeleted items that belong to the view, by name. Items that are not synced are not listed. */
export function starredInView(snapshot: ItemsSnapshot, states: Readonly<Record<string, { starred: boolean }>>, view: 'pages'): Item[] {
  const out: Item[] = [];
  for (const [id, state] of Object.entries(states)) {
    const item = snapshot.byId[id];
    if (state.starred && item && !item.deleted && inDedicatedView(item.type, view)) out.push(item);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
