/**
 * @file photoFoldersApi.ts
 * @description Which folders the Photos section shows (`GET` and `PUT /api/photos/folders`, docs/api/photos-folders.md), and the realtime nudge on `photos/<workspace>` when the owner changes them.
 * Used by: the Photos folders store.
 */
import { pb } from "./client";

export interface PhotoFolder {
  id: string;
  name: string;
  /** Where the folder sits, for people ("Drive", "Drive / Archive"). */
  path: string;
}

export interface PhotoFolders {
  /** The folders Photos shows; empty when the workspace has no Photos folder and nothing is chosen. */
  folders: PhotoFolder[];
  /** Nothing is chosen: `folders` is the root folder called Photos (or empty). */
  isDefault: boolean;
  /** Only the workspace owner changes the setting. */
  canManage: boolean;
}

export const fetchPhotoFolders = (workspace: string): Promise<PhotoFolders> =>
  pb.send<PhotoFolders>("/api/photos/folders", { method: "GET", query: { workspace }, requestKey: null });

/** Saves the chosen folder ids; an empty list goes back to the default Photos folder. */
export const savePhotoFolders = (workspace: string, folders: string[]): Promise<PhotoFolders> =>
  pb.send<PhotoFolders>("/api/photos/folders", { method: "PUT", query: { workspace }, body: { folders }, requestKey: null });

/** Calls back when the owner changed the Photos folders (the server's `photos/<workspace>` topic). */
export function subscribeToPhotoFolders(workspace: string, callback: () => void): () => void {
  const unsubscribe = pb.realtime.subscribe(`photos/${workspace}`, () => callback());
  return () => {
    void unsubscribe.then((off) => off()).catch(() => undefined);
  };
}
