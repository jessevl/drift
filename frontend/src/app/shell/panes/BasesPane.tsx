/**
 * @file BasesPane.tsx
 * @description The Bases pane: All bases, Recent and Starred, then the real folder tree trimmed to the folders that hold bases, with the bases inside their folders.
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedSidebar.tsx (the list sections)
 *
 * Recent and Starred lead to the drive's lists. The pane is the Whiteboards pane for databases: the same tree, the same
 * context menu and drag behavior.
 * Used by: the app shell.
 */
import { useMemo } from 'react';
import { useLocation } from '@tanstack/react-router';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { typeTreeTotal } from '@/stores/selectors/typeTree';
import type { TreeRowData } from '../tree/treeKeys';
import { LinkList, PaneFrame, PaneIcon } from './PaneParts';
import { TypeTreeSection } from './TypeTreeSection';

export function BasesPane() {
  const { pathname } = useLocation();
  const snapshot = useItemsStore(selectSnapshot);
  const total = useMemo(() => typeTreeTotal(snapshot, 'bases'), [snapshot]);

  const quick: TreeRowData[] = [
    { key: 'all', depth: 0, label: 'All bases', href: '/bases', icon: <PaneIcon name="allbases" />, count: total, current: pathname === '/bases' },
    { key: 'recent', depth: 0, label: 'Recent', href: '/drive/recent', icon: <PaneIcon name="recent" /> },
    { key: 'starred', depth: 0, label: 'Starred', href: '/drive/starred', icon: <PaneIcon name="star" /> },
  ];

  return (
    <PaneFrame>
      <LinkList label="Base views" rows={quick} />
      <TypeTreeSection view="bases" label="Bases" empty="No bases yet." folderCounts />
    </PaneFrame>
  );
}
