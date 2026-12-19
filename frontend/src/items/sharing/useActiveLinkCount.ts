/**
 * @file useActiveLinkCount.ts
 * @description How many public links of an item are active right now, for the quiet count on the Drive header's Share pill. It reads the item's link list once per item and again when the share dialog closes (links are made and revoked there); offline or on an error it says 0, which hides the count.
 * Used by: ChildrenView.
 */
import { useEffect, useState } from 'react';
import { fetchItemLinks } from '@/api/sharingApi';
import { isWarmItem, useShareDialogStore } from '@/stores/shareDialogStore';

/** The active links of `itemId` (0 for none, or for no item). */
export function useActiveLinkCount(itemId: string | null): number {
  const [counted, setCounted] = useState<{ id: string; count: number } | null>(null);
  // The dialog opens and closes around every change to the links.
  const dialogOpen = useShareDialogStore((s) => s.item !== null && !isWarmItem(s.item));
  useEffect(() => {
    if (!itemId || dialogOpen) return;
    let live = true;
    fetchItemLinks(itemId)
      .then((links) => {
        if (live) setCounted({ id: itemId, count: links.filter((link) => link.status === 'active').length });
      })
      .catch(() => {
        if (live) setCounted({ id: itemId, count: 0 });
      });
    return () => {
      live = false;
    };
  }, [itemId, dialogOpen]);
  return counted && counted.id === itemId ? counted.count : 0;
}
