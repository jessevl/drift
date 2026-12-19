/**
 * @file useUploadDestination.ts
 * @description Where files that are dropped, pasted or picked go when no folder is named: the folder open in the drive, else the workspace root. Other views (pages, tasks, whiteboards) have system folders of their own, which uploads should not fill.
 * Used by: the app shell, which hands it to the upload host, and the create menu.
 */
import { useCallback } from 'react';
import { useLocation } from '@tanstack/react-router';
import { createTarget } from './createActions';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';

interface UploadDestination {
  /** The folder id; '' is the workspace root. */
  parent: string;
  /** Its name for messages ("Drive" for the root). */
  name: string;
  /** Files go to the first Photos folder (see ensurePhotosFolder), not to `parent`. */
  photos?: boolean;
}

/** The current destination, read at the moment of use (so event handlers never see a stale folder). */
export function useUploadDestination(): () => UploadDestination {
  const { pathname } = useLocation();
  return useCallback(() => {
    const snapshot = selectSnapshot(useItemsStore.getState());
    const target = createTarget(pathname, snapshot);
    if (target.view === 'photos') return { parent: '', name: 'Photos', photos: true };
    const parent = target.view === 'drive' ? target.parent : '';
    return { parent, name: nameOfFolder(parent) };
  }, [pathname]);
}

/** A folder's name, looked up among the synced items and the folders the user visited. */
function nameOfFolder(id: string): string {
  if (id === '') return 'Drive';
  const item = useItemsStore.getState().byId[id] ?? useVisitedFoldersStore.getState().byId[id];
  return item ? item.name : 'this folder';
}
