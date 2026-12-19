/**
 * @file useFolderCounts.ts
 * @description The numbers on a folder's tab pills when the loaded rows are only part of the folder: asked of the server, with the view's other filters applied, and again whenever the listing changed.
 * Used by: ChildrenView.
 */
import { useEffect, useState } from 'react';
import { fetchFolderCounts } from '@/api/listingApi';
import { serverFilters } from '@/items/filters';
import type { ItemType } from '@/items/types';
import type { ItemFilters } from '@/items/viewSettings';
import { filtersKey } from '@/stores/driveStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

type Counts = Record<ItemType | 'all', number>;

/**
 * Counts by listed type from the server, or null while `enabled` is false (the loaded rows are the whole folder, so the
 * client can count them) or before the answer arrives. `version` changes whenever the listing did.
 */
export function useFolderCounts(containerId: string, filters: ItemFilters, enabled: boolean, version: string): Counts | null {
  const workspace = useWorkspaceStore((s) => s.currentWorkspaceId);
  const wanted = serverFilters({ ...filters, tab: 'all' });
  const key = `${containerId}|${filtersKey(wanted)}|${version}`;
  // The counts of the same folder and filters stay while a refresh runs (more pages loaded): the tab pills must not flip to partial counts and back.
  const base = `${containerId}|${filtersKey(wanted)}`;
  const [loaded, setLoaded] = useState<{ base: string; counts: Counts } | null>(null);

  useEffect(() => {
    if (!enabled || !workspace) return;
    let current = true;
    fetchFolderCounts(containerId === '' ? 'root' : containerId, workspace, wanted)
      .then((counts) => {
        if (current) setLoaded({ base, counts: counts as Counts });
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
    // `wanted` is rebuilt every render; its text is in `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, workspace, containerId, key]);

  return enabled && loaded?.base === base ? loaded.counts : null;
}
