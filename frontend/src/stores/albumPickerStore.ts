/**
 * @file albumPickerStore.ts
 * @description Whether the "Add to album" picker is open and for which photos. Opened by the selection pill of Photos and the photo menus, drawn by AlbumPicker.
 * Used by: PhotosView, AlbumPicker.
 */
import { create } from "zustand";
import { devtools } from "zustand/middleware";
import type { Item } from "@/items/types";

interface AlbumPickerState {
  /** The photos to add; empty while closed. */
  photos: Item[];
  /** Called after the photos were added, so a view can refresh. */
  onAdded: (() => void) | null;
  request: (photos: readonly Item[], onAdded?: () => void) => void;
  close: () => void;
}

export const useAlbumPickerStore = create<AlbumPickerState>()(
  devtools(
    (set) => ({
      photos: [],
      onAdded: null,
      request: (photos, onAdded) => set({ photos: [...photos], onAdded: onAdded ?? null }, false, "request"),
      close: () => set({ photos: [], onAdded: null }, false, "close"),
    }),
    { name: "albumPickerStore" },
  ),
);
