/**
 * @file PageView.tsx
 * @description The page type's full view at `/i/$id`. A plain page is its body in a scrolling stage. The index page of a page folder opens as the page with the rest of the folder as its subpages: the folder's children listing, with the page body in its index slot.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageDetailView.tsx
 *
 * Used by: the type registry (the page's `View` slot, lazily loaded, hence the default export).
 */
import { useEffect } from 'react';
import { prefetchPageVersions } from '@/api/pageVersionsPeek';
import { preloadPictures } from '@/items/pictures/preloadPictures';
import { ChildrenView } from '@/items/children/ChildrenView';
import { useViewSettings } from '@/items/children/useViewSettings';
import { useItemsStore } from '@/stores/itemsStore';
import { PageBody } from './PageBody';
import { usePageFolderState } from './usePageFolderState';
import { STAGE_SCROLL, stageScroll } from '@frameer/shell/stageScroll';

function FolderIndexView({ folderId, pageId }: { folderId: string; pageId: string }) {
  const { view, update } = useViewSettings(folderId);
  const folder = useItemsStore((s) => s.byId[folderId]);
  return <ChildrenView containerId={folderId} container={folder} viewSettings={view} onViewSettingsChange={update} source="synced" indexSlot={<PageBody itemId={pageId} />} />;
}

/** Once the page has shown, on idle: what its first actions need is fetched, so Add subpage (an empty page with template cards) and the Versions panel do not start from nothing. */
function usePrefetchPageActions(itemId: string): void {
  useEffect(() => {
    const run = () => {
      preloadPictures();
      prefetchPageVersions(itemId);
    };
    if ('requestIdleCallback' in window) {
      const handle = window.requestIdleCallback(run, { timeout: 1500 });
      return () => window.cancelIdleCallback(handle);
    }
    const timer = setTimeout(run, 800);
    return () => clearTimeout(timer);
  }, [itemId]);
}

export default function PageView({ itemId }: { itemId: string }) {
  usePrefetchPageActions(itemId);
  const item = useItemsStore((s) => s.byId[itemId]);
  const { folder } = usePageFolderState(item);
  if (folder) return <FolderIndexView folderId={folder.id} pageId={itemId} />;
  return (
    <div data-page-scroll {...stageScroll} className={`h-full overflow-y-auto ${STAGE_SCROLL} [&:has([data-testid=page-cover])]:pt-0`}>
      <PageBody itemId={itemId} />
    </div>
  );
}
