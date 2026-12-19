/**
 * @file albumsFolder.ts
 * @description Where new albums live when nobody chose a place: the folder "Photos > Albums" of the workspace, made on first use. Album groups are plain folders inside it. The lookup is by name, ignoring case, like every name in a folder, so a workspace that already has a "Photos" folder keeps using it. Nothing here writes `path`; folders are made through the normal create path.
 * Used by: albumActions, NewAlbumDialog, AlbumsPage.
 */
import { fetchChildren } from "@/api/itemsApi";
import type { Item } from "@/items/types";
import { useItemsStore } from "@/stores/itemsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export const PHOTOS_FOLDER = "Photos";
export const ALBUMS_FOLDER = "Albums";

/** The folder called `name` (any case) directly under `parent` ('' is the root), among `items`. */
export function findFolder(items: readonly Item[], parent: string, name: string): Item | undefined {
  const wanted = name.toLowerCase();
  return items.find((item) => item.type === "folder" && !item.deleted && item.parent === parent && item.name.toLowerCase() === wanted);
}

/** The folder under `parent` as this device knows it, else as the server lists it (folders without native items are not synced). */
async function folderUnder(parent: string, name: string): Promise<Item | undefined> {
  const known = findFolder(Object.values(useItemsStore.getState().byId), parent, name);
  if (known) return known;
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  if (!workspace) return undefined;
  try {
    const page = await fetchChildren(parent === "" ? "root" : parent, workspace, { types: ["folder"], limit: 500 });
    return findFolder(page.items, parent, name);
  } catch {
    return undefined; // offline: a new folder is made locally and merged by name like any other
  }
}

/** The id of "Photos > Albums", making either folder when it is missing. */
export async function ensureAlbumsFolder(): Promise<string> {
  const create = useItemsStore.getState().createItem;
  const photos = (await folderUnder("", PHOTOS_FOLDER)) ?? (await create({ type: "folder", name: PHOTOS_FOLDER, parent: "" }));
  const albums = (await folderUnder(photos.id, ALBUMS_FOLDER)) ?? (await create({ type: "folder", name: ALBUMS_FOLDER, parent: photos.id }));
  return albums.id;
}

/** The albums folder when this device knows it already (no request); the page uses it to tell the top level from a group. */
export function knownAlbumsFolder(items: readonly Item[]): Item | undefined {
  const photos = findFolder(items, "", PHOTOS_FOLDER);
  return photos ? findFolder(items, photos.id, ALBUMS_FOLDER) : undefined;
}
