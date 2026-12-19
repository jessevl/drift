/**
 * @file photoFoldersStore.ts
 * @description The folders the Photos section shows, for the open workspace: loaded once, set by the owner in Settings, and reloaded when the server says they changed. Photos reads it for its empty state and for where uploads go; Settings reads and writes it.
 * Used by: the Photos view, Settings › Photos, the upload destination.
 */
import { create } from "zustand";
import { devtools } from "zustand/middleware";
import { fetchPhotoFolders, savePhotoFolders, subscribeToPhotoFolders, type PhotoFolder } from "@/api/photoFoldersApi";

interface PhotoFoldersState {
  workspace: string;
  loaded: boolean;
  folders: PhotoFolder[];
  isDefault: boolean;
  canManage: boolean;
  refresh: (workspace: string) => Promise<void>;
  /** Saves the chosen ids (empty = the default Photos folder) and keeps what the server answers. */
  save: (workspace: string, ids: string[]) => Promise<void>;
}

export const usePhotoFoldersStore = create<PhotoFoldersState>()(
  devtools(
    (set) => ({
      workspace: "",
      loaded: false,
      folders: [],
      isDefault: true,
      canManage: false,
      refresh: async (workspace) => {
        const body = await fetchPhotoFolders(workspace);
        set({ workspace, loaded: true, ...body }, false, "refresh");
      },
      save: async (workspace, ids) => {
        const body = await savePhotoFolders(workspace, ids);
        set({ workspace, loaded: true, ...body }, false, "save");
      },
    }),
    { name: "PhotoFoldersStore" },
  ),
);

/** Loads the folders and keeps them in step with the server for one workspace; returns the unsubscribe. `onChange` runs after a reload caused by a change, not after the first load. */
export function watchPhotoFolders(workspace: string, onChange?: () => void): () => void {
  const refresh = () => usePhotoFoldersStore.getState().refresh(workspace);
  void refresh().catch(() => undefined);
  return subscribeToPhotoFolders(workspace, () => void refresh().then(() => onChange?.(), () => undefined));
}
