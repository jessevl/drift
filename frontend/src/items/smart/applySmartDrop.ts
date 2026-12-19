/**
 * @file applySmartDrop.ts
 * @description Applies what a drop on a smart folder can set: adds the first tag of a tag rule, stars for "starred". Each goes through the existing item writes; a drop never moves anything.
 * Used by: the smart folder drop target.
 */
import type { DropAction } from '@/api/smartApi';
import { setStarred } from '@/items/actions/operations';
import { useItemStateStore } from '@/stores/itemStateStore';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';

export interface DroppedThings {
  items: readonly Item[];
}

export interface SmartDropResult {
  /** How many things changed. */
  count: number;
  /** Puts every changed value back as it was. */
  undo: () => Promise<void>;
}

/** Applies the actions to the dropped items; returns how many things changed and how to undo it. */
export async function applySmartDrop(actions: readonly DropAction[], dropped: DroppedThings): Promise<SmartDropResult> {
  const changed = new Set<string>();
  const reverts: Array<() => Promise<void> | void> = [];
  for (const action of actions) {
    if (action.field === 'tag' && action.tag) {
      for (const item of dropped.items) {
        const current = useItemsStore.getState().byId[item.id]?.tags ?? item.tags ?? [];
        if (current.includes(action.tag)) continue;
        await useItemsStore.getState().updateItem(item.id, { tags: [...current, action.tag] });
        reverts.push(() => useItemsStore.getState().updateItem(item.id, { tags: current }));
        changed.add(item.id);
      }
    }
    if (action.field === 'starred') {
      const fresh = dropped.items.filter((item) => useItemStateStore.getState().byItem[item.id]?.starred !== true);
      if (await setStarred(dropped.items, true)) {
        for (const item of dropped.items) changed.add(item.id);
        // Only what this drop starred is unstarred again.
        reverts.push(() => void setStarred(fresh, false));
      }
    }
  }
  return {
    count: changed.size,
    undo: async () => {
      for (const revert of reverts.reverse()) await revert();
    },
  };
}
