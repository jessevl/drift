/**
 * @file createSheetStore.ts
 * @description Opens the create chooser: on a phone the + button's bottom sheet, on the desktop the add menu at the bar's chevron. A caller may start it on a place (a tree row's + starts inside that row).
 * Used by: the + button, the docked bar's add buttons, the tree's add buttons, CreateHost.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { CreatePlace } from '@/app/shell/createPlaces';
import type { PanelAnchor } from '@/items/ui/anchor';

interface CreateSheetState {
  open: boolean;
  /** Where the desktop menu hangs; none for the phone's sheet. */
  anchor: PanelAnchor | null;
  /** The place it starts on, when not the one the route suggests. */
  preset: CreatePlace | null;
  show: (options?: { anchor?: PanelAnchor; preset?: CreatePlace }) => void;
  hide: () => void;
}

export const useCreateSheetStore = create<CreateSheetState>()(
  devtools(
    (set) => ({
      open: false,
      anchor: null,
      preset: null,
      show: (options) => set({ open: true, anchor: options?.anchor ?? null, preset: options?.preset ?? null }, false, 'show'),
      hide: () => set({ open: false, anchor: null, preset: null }, false, 'hide'),
    }),
    { name: 'CreateSheetStore' },
  ),
);
