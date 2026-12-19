/**
 * @file newAlbumStore.ts
 * @description Whether the "New album" dialog is open, and what it starts from: the kind (album, smart album, album group), the album group you are in (the default place) and, for a saved timeline filter, a name and its rules. Opened by the Photos pane, the Albums page and the header's More menu; drawn once by the item overlay host.
 * Used by: PhotosPane, AlbumsPage, usePhotosTools, NewAlbumDialog.
 */
import { create } from "zustand";
import { devtools } from "zustand/middleware";
import type { SmartNode } from "@/items/smartDoc";

export type NewAlbumKind = "album" | "smart" | "group";

export interface NewAlbumRequest {
  kind: NewAlbumKind;
  /** The folder it starts in: the album group you are in. Without it the dialog defaults to Photos > Albums. */
  parent?: string;
  name?: string;
  rules?: readonly SmartNode[];
  /** Photos dropped on the Albums page's "make an album" tile: the new album starts with them. */
  photos?: readonly string[];
}

interface NewAlbumState {
  request: NewAlbumRequest | null;
  show: (kind: NewAlbumKind, options?: Omit<NewAlbumRequest, "kind">) => void;
  close: () => void;
}

export const useNewAlbumStore = create<NewAlbumState>()(
  devtools(
    (set) => ({
      request: null,
      show: (kind, options) => set({ request: { kind, ...options } }, false, "show"),
      close: () => set({ request: null }, false, "close"),
    }),
    { name: "newAlbumStore" },
  ),
);
