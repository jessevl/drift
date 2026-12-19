/**
 * @file WhiteboardsPane.tsx
 * @description The Whiteboards pane: All boards, Recent and Starred, then the real folder tree trimmed to the folders that hold boards, with the boards inside their folders.
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedSidebar.tsx (the list sections)
 *
 * Recent and Starred lead to the drive's lists. The tree is the same one every pane shows (see TypeTreeSection).
 * Used by: the app shell.
 */
import { useMemo } from 'react';
import { useLocation } from '@tanstack/react-router';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { typeTreeTotal } from '@/stores/selectors/typeTree';
import type { TreeRowData } from '../tree/treeKeys';
import { LinkList, PaneFrame, PaneIcon } from './PaneParts';
import { TypeTreeSection } from './TypeTreeSection';

export function WhiteboardsPane() {
  const { pathname } = useLocation();
  const snapshot = useItemsStore(selectSnapshot);
  const total = useMemo(() => typeTreeTotal(snapshot, 'whiteboards'), [snapshot]);

  const quick: TreeRowData[] = [
    { key: 'all', depth: 0, label: 'All boards', href: '/whiteboards', icon: <PaneIcon name="allboards" />, count: total, current: pathname === '/whiteboards' },
    { key: 'recent', depth: 0, label: 'Recent', href: '/drive/recent', icon: <PaneIcon name="recent" /> },
    { key: 'starred', depth: 0, label: 'Starred', href: '/drive/starred', icon: <PaneIcon name="star" /> },
  ];

  return (
    <PaneFrame>
      <LinkList label="Whiteboard views" rows={quick} />
      <TypeTreeSection view="whiteboards" label="Whiteboards" empty="No whiteboards yet." folderCounts />
    </PaneFrame>
  );
}
