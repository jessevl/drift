/**
 * @file TypeTreeSection.tsx
 * @description The "Folders" section of the Tasks, Whiteboards and Bases panes: the real folder tree trimmed to the folders that hold that type, with a switch for showing the folders that hold none. Folders are open by default; the current item's folders open by themselves. With nothing of the type it says so instead of showing an empty tree.
 * Used by: the Tasks, Whiteboards and Bases panes.
 */
import { useEffect, useMemo } from 'react';
import { Eye, EyeOff } from '@/items/icons/lucide';
import { useLocation } from '@tanstack/react-router';
import type { Item } from '@/items/types';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { typeTree, typeTreeAncestors, type TypeTreeView } from '@/stores/selectors/typeTree';
import { useUIStore } from '@/stores/uiStore';
import { Tree } from '../tree/Tree';
import { typeRows, type TypeRowOptions } from '../tree/treeRows';
import { itemIdOfPath } from '../views';
import type { EmptyKind } from '@frameer/components/ui/EmptyState';
import { EmptyNote, PaneSection } from './PaneParts';

const KIND_OF: Record<TypeTreeView, EmptyKind> = { tasks: 'tasks', whiteboards: 'whiteboards', bases: 'bases' };

interface Props {
  view: TypeTreeView;
  /** Names the tree for screen readers ("Whiteboards"). */
  label: string;
  /** Said when the workspace has none of the type ("No whiteboards yet."). */
  empty: string;
  /** Items to leave out although they are of the type. */
  skip?: (item: Item) => boolean;
  /** Folders show how many items they hold. */
  folderCounts: boolean;
  /** Extra fields for an item's row; keep it stable (useCallback), the rows are rebuilt when it changes. */
  forItem?: TypeRowOptions['forItem'];
}

export function TypeTreeSection({ view, label, empty, skip, folderCounts, forItem }: Props) {
  const { pathname } = useLocation();
  const snapshot = useItemsStore(selectSnapshot);
  const collapsedList = useUIStore((s) => s.collapsedTree);
  const setCollapsed = useUIStore((s) => s.setTreeCollapsed);
  const showEmpty = useUIStore((s) => s.showEmptyFolders);
  const setShowEmpty = useUIStore((s) => s.setShowEmptyFolders);
  const currentId = itemIdOfPath(pathname);

  const collapsed = useMemo(() => new Set(collapsedList), [collapsedList]);
  const nodes = useMemo(() => typeTree(snapshot, view, { collapsed, showEmpty, ...(skip ? { skip } : {}) }), [snapshot, view, collapsed, showEmpty, skip]);
  const rows = useMemo(
    () => typeRows(nodes, currentId, (folder, open) => setCollapsed(folder.id, !open), { folderCounts, ...(forItem ? { forItem } : {}) }),
    [nodes, currentId, setCollapsed, folderCounts, forItem],
  );

  // The folders above the open item open, so it is visible in the tree.
  useEffect(() => {
    if (!currentId) return;
    // Read at the moment the open item changes, not on every change of the items: closing a folder by hand while an item inside is open must stick.
    for (const id of typeTreeAncestors(selectSnapshot(useItemsStore.getState()), currentId)) {
      if (useUIStore.getState().collapsedTree.includes(id)) setCollapsed(id, false);
    }
  }, [currentId, setCollapsed]);

  const toggleEmpty = (
    <button
      type="button"
      onClick={() => setShowEmpty(!showEmpty)}
      aria-label={showEmpty ? 'Hide empty folders' : 'Show empty folders'}
      aria-pressed={showEmpty}
      title={showEmpty ? 'Hide empty folders' : 'Show empty folders'}
      className="flex h-6 w-6 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
    >
      {showEmpty ? <Eye className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" /> : <EyeOff className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />}
    </button>
  );

  return (
    <PaneSection title="Folders" action={toggleEmpty}>
      {rows.length > 0 ? <Tree label={label} rows={rows} /> : <EmptyNote kind={KIND_OF[view]}>{empty}</EmptyNote>}
    </PaneSection>
  );
}
