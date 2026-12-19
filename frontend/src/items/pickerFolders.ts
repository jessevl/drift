/**
 * @file pickerFolders.ts
 * @description The folders of a folder as the server lists them, for the destination picker's tree, kept for the session. The workspace root lists folders this device does not sync (a folder of only files), so the picker's first level would otherwise wait on the server each time it opens. The item menu loads the root as it opens, the picker draws from what is kept at once and asks the server again for anything newer.
 * Used by: DestinationPicker, ItemOverlays (the item menu).
 */
import { fetchChildren } from '@/api/itemsApi';
import type { Item } from './types';

const kept = new Map<string, readonly Item[]>();
const asked = new Map<string, Promise<readonly Item[]>>();

const keyOf = (workspace: string, folder: string) => `${workspace}\u0000${folder}`;

/** The folders last listed for this folder ('' is the root), or undefined when it was never listed. */
export function keptFolders(workspace: string, folder: string): readonly Item[] | undefined {
  return kept.get(keyOf(workspace, folder));
}

/** Lists the folders of a folder ('' is the root) from the server and keeps them; a second call while one is under way shares it. */
export function loadFolders(workspace: string, folder: string): Promise<readonly Item[]> {
  const key = keyOf(workspace, folder);
  const running = asked.get(key);
  if (running) return running;
  const request = fetchChildren(folder === '' ? 'root' : folder, workspace, { types: ['folder'], limit: 500 })
    .then((page) => {
      kept.set(key, page.items);
      return page.items;
    })
    .finally(() => asked.delete(key));
  asked.set(key, request);
  return request;
}

/** Forgets everything kept (tests). */
export function forgetFolders(): void {
  kept.clear();
  asked.clear();
}
