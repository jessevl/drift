/**
 * @file versionsRequestStore.ts
 * @description A request to show an item's full Versions page in the side panel (the "Versions" row of the context menu). The Info panel takes the request for the item it shows, opens the page and clears the request.
 * Used by: the item commands (set), the Info panel (take).
 */
import { create } from 'zustand';

interface VersionsRequestState {
  /** The item whose Versions page should open, or null. */
  itemId: string | null;
  request: (itemId: string) => void;
  /** Returns true, and forgets the request, when it is for this item. */
  take: (itemId: string) => boolean;
}

export const useVersionsRequestStore = create<VersionsRequestState>((set, get) => ({
  itemId: null,
  request: (itemId) => set({ itemId }),
  take: (itemId) => {
    if (get().itemId !== itemId) return false;
    set({ itemId: null });
    return true;
  },
}));
