/**
 * @file usePageFolderState.ts
 * @description What a page's place in the tree means for its view: whether it is a page folder's index, the folder, how many subpages it has, whether the folder can turn back into a page, and where the page is shown to live.
 *
 * Used by: PageBody and PageView.
 */
import { useMemo } from 'react';
import type { Item } from '@/items/types';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { childrenOf } from '@/stores/selectors/tree';

export interface PageFolderState {
  /** The page is the index of a page folder. */
  isIndex: boolean;
  /** That folder. */
  folder: Item | undefined;
  /** Pages (and page folders) inside the folder besides the index. */
  subpageCount: number;
  /** The folder holds only its index, so it can turn back into a page. */
  canConvertBack: boolean;
  /** The folder the page lives in: for an index, the folder's own parent. */
  location: Item | undefined;
}

export function usePageFolderState(item: Item | undefined): PageFolderState {
  const snapshot = useItemsStore(selectSnapshot);
  return useMemo(() => {
    const parent = item?.parent ? snapshot.byId[item.parent] : undefined;
    const folder = item && parent && parent.index === item.id ? parent : undefined;
    const subpageCount = folder ? childrenOf(snapshot, folder.id).filter((child) => child.id !== item?.id && (child.type === 'page' || (child.type === 'folder' && child.index !== ''))).length : 0;
    // The folder's counters arrive after its pages (and can lag behind them), so a child on the device rules out converting back whatever they say.
    const holdsOnlyIndex = folder ? childrenOf(snapshot, folder.id).every((child) => child.id === item?.id) : false;
    const canConvertBack = Boolean(folder && holdsOnlyIndex && folder.nativeCount === 1 && folder.lazyCount === 0);
    const location = folder ? (folder.parent ? snapshot.byId[folder.parent] : undefined) : parent;
    return { isIndex: Boolean(folder), folder, subpageCount, canConvertBack, location };
  }, [item, snapshot]);
}
