/**
 * @file DrivePane.tsx
 * @description The Drive pane: Home (`/`), Recent, Starred, Shared, Activity, the Smart folders overview, the folder tree (rooted at the Drive root row) (synced folders; opening a folder with unsynced children loads them through the drive store), Trash and the storage meter. Photos and its albums have their own pane.
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedSidebar.tsx (the tree sections)
 *
 * Opened folders are watched, so their listings refresh on changes.
 * Used by: the app shell.
 */
import { useEffect, useMemo } from 'react';
import { useLocation } from '@tanstack/react-router';
import { DEFAULT_SORT } from '@/items/sort';
import type { Item } from '@/items/types';
import { listingKey, needsFirstPage, useDriveStore } from '@/stores/driveStore';
import { useItemById } from '@/items/useItemById';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { smartItems } from '@/stores/selectors/smart';
import { driveTree } from '@/stores/selectors/tree';
import { useUIStore } from '@/stores/uiStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { syncEngine } from '@/sync/engine';
import { Tree } from '../tree/Tree';
import type { TreeRowData } from '../tree/treeKeys';
import { driveRows } from '../tree/treeRows';
import { folderIdOfPath, itemIdOfPath } from '../views';
import { driveHomeRow, driveRootRow, sharedQuickRows } from './quickRows';
import { LinkList, PaneFrame, PaneIcon, PaneSection } from './PaneParts';
import { StorageMeter } from './StorageMeter';

// The tree only needs names, types and counters: the compact shape.
const PANE_VARIANT = { shape: 'compact' } as const;
const listingOf = (folderId: string) => listingKey(folderId, DEFAULT_SORT, PANE_VARIANT);

export function DrivePane() {
  const { pathname } = useLocation();
  const snapshot = useItemsStore(selectSnapshot);
  const expandedList = useUIStore((s) => s.expandedFolders);
  const setExpanded = useUIStore((s) => s.setFolderExpanded);
  const listings = useDriveStore((s) => s.listings);
  const listing = useDriveStore((s) => s.listing);
  const loadMore = useDriveStore((s) => s.loadMore);
  const workspaceName = useWorkspaceStore((s) => s.currentWorkspace?.name) || undefined;
  const storageUsed = useWorkspaceStore((s) => s.currentWorkspace?.storageUsed ?? 0);
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspaceId);
  const rootCount = useWorkspaceStore((s) => s.currentWorkspace?.rootCount ?? 0);

  const smartCount = useMemo(() => smartItems(snapshot.byId).length, [snapshot.byId]);
  const expanded = useMemo(() => new Set(expandedList), [expandedList]);
  const itemId = itemIdOfPath(pathname);
  const currentFolder = folderIdOfPath(pathname) ?? (itemId ? (snapshot.byId[itemId]?.parent ?? null) : null);

  // The folders a listing has loaded that this device does not sync. `listings` changes when a page arrives.
  const lazyFolders = useMemo(
    () =>
      (folderId: string): Item[] =>
        listings[listingOf(folderId)] ? listing(folderId, DEFAULT_SORT, PANE_VARIANT).rows.filter((row) => !row.synced).map((row) => row.item) : [],
    [listings, listing],
  );
  const tree = useMemo(() => driveTree(snapshot, expanded, lazyFolders), [snapshot, expanded, lazyFolders]);
  const rows = useMemo(() => driveRows(tree, currentFolder, (folder, open) => setExpanded(folder.id, open)), [tree, currentFolder, setExpanded]);

  // The tree follows the person: the folders above the open one open, so it is in view and lit.
  // A folder that holds only files is not synced (the folder row of the stage or a deep link brings it in), so the path
  // comes from whichever store knows the folder: synced, listed, visited, or fetched for this reader.
  const openFolder = useItemById(currentFolder);
  const openPath = openFolder?.path;
  useEffect(() => {
    if (!currentFolder || !openPath) return;
    const open = new Set(useUIStore.getState().expandedFolders);
    for (const id of openPath.split('/')) {
      if (id !== '' && id !== currentFolder && !open.has(id)) setExpanded(id, true);
    }
  }, [currentFolder, openPath, setExpanded]);

  // The root shows folders without native items too: watch it while the pane is open (the effect below loads it).
  useEffect(() => {
    syncEngine.watchFolder('root');
    return () => syncEngine.unwatchFolder('root');
  }, []);

  // Every open folder is watched while it is open.
  useEffect(() => {
    for (const id of expandedList) syncEngine.watchFolder(id);
    return () => {
      for (const id of expandedList) syncEngine.unwatchFolder(id);
    };
  }, [expandedList]);

  // An open folder loads its server listing, and again after a change invalidated it.
  useEffect(() => {
    for (const id of expandedList) {
      if (needsFirstPage(listings[listingOf(id)])) void loadMore(id, DEFAULT_SORT, PANE_VARIANT);
    }
  }, [expandedList, listings, loadMore]);

  // The root listing starts over after a change too.
  useEffect(() => {
    if (needsFirstPage(listings[listingOf('')])) void loadMore('', DEFAULT_SORT, PANE_VARIANT);
  }, [listings, loadMore]);

  const quick: TreeRowData[] = [
    driveHomeRow(pathname),
    ...sharedQuickRows(pathname),
    { key: 'activity', depth: 0, label: 'Activity', href: '/drive/activity', icon: <PaneIcon name="activity" />, current: pathname === '/drive/activity' },
    // One row opens the overview of every smart folder.
    { key: 'smart', depth: 0, label: 'Smart folders', href: '/drive/smart', icon: <PaneIcon name="smartfolder" />, current: pathname === '/drive/smart', ...(smartCount > 0 ? { count: smartCount } : {}) },
    { key: 'duplicates', depth: 0, label: 'Duplicates', href: '/drive/duplicates', icon: <PaneIcon name="duplicates" />, current: pathname === '/drive/duplicates' },
  ];
  // The root is the top node of the tree; the folders hang under it.
  const treeRowsWithRoot = useMemo(
    () => [driveRootRow(pathname, workspaceName, rootCount), ...rows.map((row) => ({ ...row, depth: row.depth + 1 }))],
    [pathname, workspaceName, rootCount, rows],
  );
  const trash: TreeRowData[] = [{ key: 'trash', depth: 0, label: 'Trash', href: '/drive/trash', icon: <PaneIcon name="trash" />, current: pathname === '/drive/trash' }];

  return (
    // Trash sits in the footer, above the storage meter: under the tree it jumped down by the height of the folders when they
    // arrived (a layout shift on every cold load), and a long tree pushed it out of sight.
    <PaneFrame
      footer={
        <>
          <LinkList label="Trash" rows={trash} />
          <div className="pt-2">
            <StorageMeter workspaceId={workspaceId} storageUsed={storageUsed} />
          </div>
        </>
      }
    >
      <LinkList label="Quick access" rows={quick} />
      <PaneSection title="Folders"><Tree label="Folders" rows={treeRowsWithRoot} /></PaneSection>
    </PaneFrame>
  );
}
