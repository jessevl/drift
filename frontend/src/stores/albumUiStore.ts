/**
 * @file albumUiStore.ts
 * @description Which smart albums are open in their rule editor. Making a smart album sets it before the view opens, so the editor is what the person lands in.
 * Used by: AlbumView, AlbumsPage.
 */
import { create } from "zustand";
import { devtools } from "zustand/middleware";

interface AlbumUiState {
  editing: Record<string, boolean>;
  startEdit: (id: string) => void;
  stopEdit: (id: string) => void;
}

export const useAlbumUiStore = create<AlbumUiState>()(
  devtools(
    (set) => ({
      editing: {},
      startEdit: (id) => set((s) => ({ editing: { ...s.editing, [id]: true } }), false, "startEdit"),
      stopEdit: (id) =>
        set(
          (s) => {
            const { [id]: _removed, ...rest } = s.editing;
            void _removed;
            return { editing: rest };
          },
          false,
          "stopEdit",
        ),
    }),
    { name: "albumUiStore" },
  ),
);
