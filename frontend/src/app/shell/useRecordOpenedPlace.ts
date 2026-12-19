/**
 * @file useRecordOpenedPlace.ts
 * @description Remembers the folder the person opens (a drive folder, a page folder) as a recent place on this device, so the create chooser and the place picker can offer it.
 * Used by: the app shell.
 */
import { useEffect } from 'react';
import { isContainerType } from '@/items/registry';
import { useItemsStore } from '@/stores/itemsStore';
import { useRecentPlacesStore } from '@/stores/recentPlacesStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { folderIdOfPath, itemIdOfPath } from './views';

export function useRecordOpenedPlace(pathname: string): void {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const id = folderIdOfPath(pathname) ?? itemIdOfPath(pathname);
  // A folder, synced or known from opening it (one with only files is not synced); an open file or page, or a system folder, is not a place.
  const synced = useItemsStore((s) => (id ? s.byId[id] : undefined));
  const visited = useVisitedFoldersStore((s) => (id ? s.byId[id] : undefined));
  const folder = synced ?? visited;
  const isFolder = folder !== undefined && isContainerType(folder.type) && !folder.system;
  useEffect(() => {
    if (workspace && id && isFolder) useRecentPlacesStore.getState().recordOpen(workspace, id);
  }, [workspace, id, isFolder]);
}
