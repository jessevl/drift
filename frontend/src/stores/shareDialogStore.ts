/**
 * @file shareDialogStore.ts
 * @description Opens the share dialog for an item. The dialog is rendered once, by the item overlay host.
 * Used by: the item actions (menu, selection pill, Quick Look, side panel), the Shared view, the share dialog.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Item } from '@/items/types';

/**
 * A stand-in that makes the overlay host render the lazy dialog once with nothing to show (`isWarmItem`), so React has
 * already got past its first Suspense reveal, which it holds back about 300 ms, by the time someone clicks Share.
 */
const WARM_ITEM = Object.freeze({ id: '' }) as unknown as Item;

/** Whether `item` is the warm-up stand-in rather than something to share. */
export function isWarmItem(item: Item | null): boolean {
  return item === WARM_ITEM;
}

interface ShareDialogState {
  item: Item | null;
  open: (item: Item) => void;
  close: () => void;
  /** Renders the lazy dialog once, invisibly; a real `open` in the meantime wins. */
  warm: () => void;
  /** Ends the warm-up unless an item has taken its place. */
  endWarm: () => void;
}

export const useShareDialogStore = create<ShareDialogState>()(
  devtools(
    (set) => ({
      item: null,
      open: (item) => set({ item }, false, 'open'),
      close: () => set({ item: null }, false, 'close'),
      warm: () => set((state) => (state.item === null ? { item: WARM_ITEM } : state), false, 'warm'),
      endWarm: () => set((state) => (state.item === WARM_ITEM ? { item: null } : state), false, 'endWarm'),
    }),
    { name: 'ShareDialogStore' },
  ),
);
