/**
 * @file albumActions.ts
 * @description What a person does with albums, as functions: make a manual album, a smart album or an album group (a folder) in a chosen place or by default in Photos > Albums, add photos with a toast that can undo it (a remove call), and remove photos with a toast that puts them back. Every call is one request for all the photos.
 * Used by: AlbumPicker, AlbumsPage, AlbumView.
 */
import { toastError, useToastStore } from "@frameer/components";
import { editAlbum, type AlbumEditResult } from "@/api/albumsApi";
import { emptySmartDoc, type SmartNode } from "@/items/smartDoc";
import type { Item } from "@/items/types";
import { syncSettled } from "@/lib/syncSettled";
import { useAlbumMembershipStore } from "@/stores/albumMembershipStore";
import { useItemsStore } from "@/stores/itemsStore";
import { albumName, EMPTY_MANUAL_DOC } from "./albumFacts";
import { ensureAlbumsFolder } from "./albumsFolder";

const photos = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "photo" : "photos"}`;

/** Membership changed: views that list a photo's albums ask again, and the caller refreshes its own view. */
function changed(onChanged?: () => void): void {
  useAlbumMembershipStore.getState().bump();
  onChanged?.();
}

/** The folder a new album goes to: the one chosen (the album group you are in), else "Photos > Albums". */
async function placeFor(parent?: string): Promise<string> {
  return parent === undefined ? ensureAlbumsFolder() : parent;
}

/** A new, empty manual album in `parent`, by default in Photos > Albums. */
export async function createManualAlbum(name = "New album", parent?: string): Promise<Item> {
  return useItemsStore.getState().createItem({ type: "album", name, parent: await placeFor(parent), doc: EMPTY_MANUAL_DOC });
}

/** A new album group: a plain folder that holds albums, in `parent`, by default in Photos > Albums. */
export async function createAlbumGroup(name = "New group", parent?: string): Promise<Item> {
  return useItemsStore.getState().createItem({ type: "folder", name, parent: await placeFor(parent) });
}

/** A new smart album in `parent`: rules that show photos only, newest first. `rules` are the ones to start with (a saved timeline filter, or the dialog's). */
export async function createSmartAlbum(name = "New smart album", rules: readonly SmartNode[] = [], parent?: string, op: "all" | "any" = "all"): Promise<Item> {
  const empty = emptySmartDoc();
  const base = { ...empty, root: { ...empty.root, op, rules: [...rules] } };
  return useItemsStore.getState().createItem({
    type: "album",
    name,
    parent: await placeFor(parent),
    doc: {
      version: 1,
      kind: "smart",
      rules: { ...base, show: ["photo"], display: { ...base.display, view: "grid", sortBy: "taken", sortDir: "desc" } },
    },
  });
}

/** An album created a moment ago may not have reached the server yet; its first edits wait for it. */
async function editWhenThere(id: string, edit: Parameters<typeof editAlbum>[1]): Promise<AlbumEditResult> {
  let last: unknown;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await editAlbum(id, edit);
    } catch (error) {
      last = error;
      if ((error as { status?: number }).status !== 404) throw error;
      // Event-driven: resolves the moment the sync queue has sent the album, not after a fixed pause.
      await syncSettled(1500);
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 150 * attempt));
    }
  }
  throw last;
}

/** Adds photos to a manual album; the toast offers Undo (and Open when `onOpen` is given), which removes exactly the ones that were new. */
export async function addToAlbum(album: Item, ids: readonly string[], onChanged?: () => void, onOpen?: () => void): Promise<boolean> {
  try {
    const result = await editWhenThere(album.id, { add: ids });
    const name = albumName(album);
    const addedOnly = ids; // an undo removes the ids that were sent; ones that were already members come back with the next add
    useToastStore.getState().addToast({
      type: "success",
      message: result.added === 0 ? `Already in ${name}` : `Added ${photos(result.added)} to ${name}`,
      onUndo:
        result.added === 0
          ? undefined
          : () => {
              void editAlbum(album.id, { remove: addedOnly }).then(
                () => changed(onChanged),
                () => toastError("Could not undo adding the photos"),
              );
            },
      // Making an album from a selection leaves you where you were; Open goes there.
      ...(onOpen ? { action: { label: "Open", onClick: onOpen } } : {}),
      duration: 8000,
    });
    changed(onChanged);
    return true;
  } catch (error) {
    toastError(error instanceof Error && error.message ? error.message : "Could not add the photos to the album");
    return false;
  }
}

/** Removes photos from a manual album (never deletes them); the toast offers Undo. */
export async function removeFromAlbum(album: Item, ids: readonly string[], onChanged?: () => void): Promise<boolean> {
  try {
    const result = await editAlbum(album.id, { remove: ids });
    useToastStore.getState().addToast({
      type: "success",
      message: `Removed ${photos(result.removed)} from ${albumName(album)}`,
      onUndo: () => {
        void editAlbum(album.id, { add: ids }).then(
          () => changed(onChanged),
          () => toastError("Could not put the photos back"),
        );
      },
      duration: 8000,
    });
    changed(onChanged);
    return true;
  } catch (error) {
    toastError(error instanceof Error && error.message ? error.message : "Could not remove the photos");
    return false;
  }
}
