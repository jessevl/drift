/**
 * @file smartGalleryStore.ts
 * @description Opens the smart folder gallery ("New smart folder"): the templates to start from, and the folder a new smart folder should look inside when the gallery was opened from one. The gallery is rendered once, by the app shell.
 * Used by: the create menu, the gallery.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

interface SmartGalleryState {
  open: boolean;
  /** A folder id the new smart folder is limited to. */
  scopeFolder: string | null;
  show: (scopeFolder?: string) => void;
  close: () => void;
}

export const useSmartGalleryStore = create<SmartGalleryState>()(
  devtools(
    (set) => ({
      open: false,
      scopeFolder: null,
      show: (scopeFolder) => set({ open: true, scopeFolder: scopeFolder ?? null }, false, 'show'),
      close: () => set({ open: false, scopeFolder: null }, false, 'close'),
    }),
    { name: 'SmartGalleryStore' },
  ),
);
