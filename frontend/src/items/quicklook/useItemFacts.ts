/**
 * @file useItemFacts.ts
 * @description The small facts Quick Look's header and the floating info panel show next to an item: the name of the folder it is in, which version of a file is current (counted from the version list), and the metadata of a photo (listings in the compact shape leave `meta` out, so it is fetched when the panel opens).
 * Used by: QuickLookHeader, the Info panel's camera rows.
 */
import { useEffect, useState } from 'react';
import { fetchItem } from '@/api/itemsApi';
import { listVersions } from '@/api/versionsApi';
import { hasBlob } from '@/items/registry';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';

const asked = new Set<string>();

/** The name of the folder the item is in ("Drive" at the root), or '' while the device does not know it. */
export function useLocationName(item: Pick<Item, 'parent'>): string {
  const synced = useItemsStore((s) => (item.parent ? s.byId[item.parent] : undefined));
  const visited = useVisitedFoldersStore((s) => (item.parent ? s.byId[item.parent] : undefined));
  const known = synced ?? visited;
  const parent = item.parent;
  // A folder this device does not sync (a photo's folder, a duplicate's) is asked for once, so the header can name it.
  useEffect(() => {
    if (parent === '' || known || asked.has(parent)) return;
    asked.add(parent);
    fetchItem(parent).then(
      (folder) => folder && useVisitedFoldersStore.getState().add([folder]),
      () => asked.delete(parent),
    );
  }, [parent, known]);
  if (item.parent === '') return 'Drive';
  return known?.name ?? '';
}


const counts = new Map<string, Promise<number>>();

/** "version 3" for a file with a history; null for other items and until the list arrives. */
export function useVersionLabel(item: Pick<Item, 'id' | 'type' | 'currentVersion'>): string | null {
  const [loaded, setLoaded] = useState<{ key: string; count: number } | null>(null);
  const key = `${item.id}:${item.currentVersion}`;
  const wanted = hasBlob(item.type);

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    let pending = counts.get(key);
    if (!pending) {
      pending = listVersions(item.id).then((versions) => versions.length);
      counts.set(key, pending);
      pending.catch(() => counts.delete(key));
    }
    pending.then(
      (count) => live && setLoaded({ key, count }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [key, item.id, wanted]);

  return wanted && loaded?.key === key && loaded.count > 0 ? `version ${loaded.count}` : null;
}

const metas = new Map<string, Promise<unknown>>();

/** The `meta` of an image (camera facts, size): the listed one when the row has it, else fetched once per version. Null until known. */
export function useItemMeta(item: Pick<Item, 'id' | 'type' | 'mime' | 'currentVersion' | 'meta'>): unknown {
  const key = `${item.id}:${item.currentVersion}`;
  const listed = typeof item.meta === 'object' && item.meta !== null;
  const wanted = !listed && item.type === 'file' && item.mime.startsWith('image/');
  const [loaded, setLoaded] = useState<{ key: string; meta: unknown } | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let live = true;
    let pending = metas.get(key);
    if (!pending) {
      pending = fetchItem(item.id).then((full) => full?.meta ?? null);
      metas.set(key, pending);
      pending.catch(() => metas.delete(key));
    }
    pending.then(
      (meta) => live && setLoaded({ key, meta }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [key, item.id, wanted]);

  if (listed) return item.meta;
  return loaded?.key === key ? loaded.meta : null;
}
