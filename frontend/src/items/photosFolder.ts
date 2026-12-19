/**
 * @file photosFolder.ts
 * @description Where an upload from the Photos section goes: the first of the Photos folders, which for the default is the root folder "Photos", made on first use. Looked up by name, ignoring case, like albumsFolder does; nothing here writes `path`.
 * Used by: the upload host, the create menu, the Photos empty state.
 */
import { findFolder, PHOTOS_FOLDER } from "@/items/albums/albumsFolder";
import { fetchChildren } from "@/api/itemsApi";
import { usePhotoFoldersStore } from "@/stores/photoFoldersStore";
import { useItemsStore } from "@/stores/itemsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

/** The id of the folder Photos uploads go to, making the root "Photos" folder when no Photos folder exists yet. */
export async function ensurePhotosFolder(): Promise<string> {
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  const known = usePhotoFoldersStore.getState();
  if (known.workspace === workspace && known.folders[0]) return known.folders[0].id;

  const local = findFolder(Object.values(useItemsStore.getState().byId), "", PHOTOS_FOLDER);
  if (local) return local.id;
  if (workspace) {
    try {
      const page = await fetchChildren("root", workspace, { types: ["folder"], limit: 500 });
      const remote = findFolder(page.items, "", PHOTOS_FOLDER);
      if (remote) return remote.id;
    } catch {
      // offline: the folder is made here and merged by name like any other
    }
  }
  const made = await useItemsStore.getState().createItem({ type: "folder", name: PHOTOS_FOLDER, parent: "" });
  if (workspace) void usePhotoFoldersStore.getState().refresh(workspace).catch(() => undefined);
  return made.id;
}
