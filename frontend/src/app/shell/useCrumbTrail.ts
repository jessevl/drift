/**
 * @file useCrumbTrail.ts
 * @description The trail of the current path (Drift's crumbs, `crumbsFor`): folders this device does not sync are known from the folders the drive opened, and an open folder that could not be fetched (offline) from the row of the listing it was opened from, so the bar names it instead of saying "Folder". An open file (listed, not synced: a document in the editor) comes from the drive's listings or its own fetch, and when its folders are unknown (its address opened directly: a link, a bookmark, a reload) they are fetched once into the visited folders, as the Drive stage does for a folder.
 * Used by: AppCrumbs (the desktop bar) and PhoneStageHeader (the last crumb is the phone bar's title, and the folder's large title).
 */
import { useEffect, useMemo } from 'react';
import { fetchItemsByIds } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import { useLocation, useSearch } from '@tanstack/react-router';
import { useDriveStore } from '@/stores/driveStore';
import { useTaskSavedViewsStore } from '@/stores/taskSavedViewsStore';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { listedItem } from '@/stores/selectors/listedItem';
import { withVisited, type ItemsSnapshot } from '@/stores/selectors/tree';
import { useItemById } from '@/items/useItemById';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { crumbsFor, type Crumb } from './crumbs';
import { folderIdOfPath, itemIdOfPath } from './views';

export function useCrumbTrail(): { trail: Crumb[]; snapshot: ItemsSnapshot } {
  const { pathname } = useLocation();
  const viewId = (useSearch({ strict: false }) as { view?: unknown }).view;
  // A saved view of a landing is named in the bar, not just its base ("All tasks").
  const savedName = useTaskSavedViewsStore((s) => (typeof viewId === 'string' && pathname.startsWith('/tasks/') ? s.views.find((v) => v.id === viewId)?.name : undefined));
  const synced = useItemsStore(selectSnapshot);
  const visited = useVisitedFoldersStore((s) => s.byId);
  const open = useItemById(itemIdOfPath(pathname));
  useOpenItemFolders(open);
  const target = itemIdOfPath(pathname) ?? folderIdOfPath(pathname);
  const unknown = target !== null && !synced.byId[target] && !visited[target];
  // The row itself (a stable reference), so the bar renders again only when that row changes.
  const listed = useDriveStore((s) => (unknown && target ? listedItem(s.listings, target, undefined)?.item : undefined));
  const snapshot = useMemo(() => {
    const known = withVisited(synced, listed ? { ...visited, [listed.id]: listed } : visited);
    // The open item as its own readers see it wins: a copy held for a visited folder can be older (a rename made here).
    return open && known.byId[open.id] !== open ? { byId: { ...known.byId, [open.id]: open }, childIds: known.childIds } : known;
  }, [synced, visited, listed, open]);
  const trail = useMemo(() => {
    const crumbs = crumbsFor(pathname, snapshot);
    return savedName ? crumbs.map((c) => (c.key.startsWith('filter-') ? { ...c, label: savedName } : c)) : crumbs;
  }, [pathname, snapshot, savedName]);
  return { trail, snapshot };
}

/** Fetches the folders above the open item that neither sync nor the visited folders know, so the trail can name them. */
function useOpenItemFolders(open: Item | null | undefined): void {
  const path = open?.path ?? '';
  useEffect(() => {
    const synced = useItemsStore.getState().byId;
    const visited = useVisitedFoldersStore.getState().byId;
    const missing = path.split('/').filter((id) => id !== '' && id !== open?.id && !synced[id] && !visited[id]);
    if (missing.length === 0) return;
    let current = true;
    fetchItemsByIds(missing)
      .then((folders) => {
        if (current && folders.length > 0) useVisitedFoldersStore.getState().add(folders);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [path, open?.id]);
}
