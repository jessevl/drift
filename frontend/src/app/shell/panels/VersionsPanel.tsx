/**
 * @file VersionsPanel.tsx
 * @description The Versions body of the side panel (a tab in some contexts, a section of the Info panel in the drive): the file history for an uploaded file, the page history for a page. One tab id, two bodies, chosen by the type registry's `versioned` flag.
 * Used by: the side panel (registered in SidePanel.tsx).
 */
import { VersionsTab } from '@/features/drive/versions/VersionsTab';
import { PageVersionsTab } from '@/features/pages/versions/PageVersionsTab';
import { getTypeDef } from '@/items/registry';
import { useSubjectItem } from './useSubjectItem';

/** `embedded` drops the tab's own heading and padding: the Info panel shows the list inside its scroll. */
export function VersionsPanel({ embedded = false }: { embedded?: boolean }) {
  const item = useSubjectItem();
  if (item && getTypeDef(item.type).versioned) return <PageVersionsTab item={item} embedded={embedded} />;
  return <VersionsTab embedded={embedded} />;
}
