/**
 * @file PagesPane.tsx
 * @description The Pages pane: Journal, Recent, Starred (when any), then the wiki tree (page folders collapsed into one node, plain folders with pages as groups with their page counts).
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedSidebar.tsx (the Pages sections)
 *
 * There is no search field: the command palette (⌘K, its Pages scope) is the one search. Journal shows even while it is empty (found through the Pages folder's listing). Recent leads to the drive's list. Starred lists the starred pages that this device syncs. The current page's ancestors open by themselves.
 * Used by: the app shell.
 */
import { useEffect, useMemo } from 'react';
import { useLocation } from '@tanstack/react-router';
import { reorderPages } from '@/items/actions/reorderPages';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { starredInView } from '@/stores/selectors/starred';
import { hoistSystemGroups, wikiTree } from '@/stores/selectors/wiki';
import { useUIStore } from '@/stores/uiStore';
import { Tree } from '../tree/Tree';
import { usePagesUndoKey } from './usePagesUndoKey';
import { usePageEdgeKeys } from './usePageEdgeKeys';
import { usePrefetchOnPress } from './usePrefetchOnPress';
import type { TreeRowData } from '../tree/treeKeys';
import { wikiAncestorKeys, wikiRows } from '../tree/treeRows';
import { itemIdOfPath } from '../views';
import { pagesHomeRow, starredPageRows } from './quickRows';
import { EmptyNote, LinkList, PaneFrame, PaneIcon, PaneSection } from './PaneParts';

export function PagesPane() {
  const { pathname } = useLocation();
  usePagesUndoKey();
  usePageEdgeKeys();
  usePrefetchOnPress();
  const snapshot = useItemsStore(selectSnapshot);
  const expandedList = useUIStore((s) => s.expandedWiki);
  const setExpanded = useUIStore((s) => s.setWikiExpanded);

  const expanded = useMemo(() => new Set(expandedList), [expandedList]);
  const currentId = itemIdOfPath(pathname);
  // The Pages system folder is where new pages go; its pages are listed at the top, not inside a "Pages" group.
  const tree = useMemo(() => hoistSystemGroups(wikiTree(snapshot), ['pages']), [snapshot]);
  const rows = useMemo(() => wikiRows(tree, expanded, currentId, setExpanded, (siblings, moved, target, position) => void reorderPages(siblings, moved, target, position)), [tree, expanded, currentId, setExpanded]);

  const states = useItemStateStore((s) => s.byItem);
  const starredRows = useMemo(() => starredPageRows(starredInView(snapshot, states, 'pages'), currentId), [snapshot, states, currentId]);

  // Open the ancestors of the page that is showing, so it is visible in the tree.
  useEffect(() => {
    if (!currentId) return;
    for (const key of wikiAncestorKeys(tree, currentId)) setExpanded(key, true);
  }, [tree, currentId, setExpanded]);

  // Journal opens (or starts) today's page, so it is there even while the Journal folder is empty and not synced.
  const quick: TreeRowData[] = [
    pagesHomeRow(pathname),
    { key: 'journal', depth: 0, label: 'Journal', href: '/pages/today', icon: <PaneIcon name="journal" />, current: pathname === '/pages/today' },
    { key: 'recent', depth: 0, label: 'Recent', href: '/drive/recent', icon: <PaneIcon name="recent" /> },
  ];

  return (
    <PaneFrame>
      <LinkList label="Quick access" rows={quick} />
      {/* Hidden while nothing is starred, so the pane stays short. */}
      {starredRows.length > 0 ? (
        <PaneSection title="Starred">
          <Tree label="Starred pages" rows={starredRows} />
        </PaneSection>
      ) : null}
      <PaneSection title="Pages">{rows.length > 0 ? <Tree label="Pages" rows={rows} /> : <EmptyNote kind="pages">No pages yet.</EmptyNote>}</PaneSection>
    </PaneFrame>
  );
}
