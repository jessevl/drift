/**
 * @file externalDrop.ts
 * @description The seam between drop targets and uploads: rows, tiles, tree rows and the window pass a drop of files from outside the browser to whoever registered as the handler, which is the upload host. Shared code (`items/dnd`) cannot import a feature, so the feature registers itself here.
 * Used by: items/dnd (drop targets, the drop hint), features/drive/upload (the upload host).
 */

/** Receives the transfer of a drop. `folderId` is the folder that was dropped on, or null for "wherever the user is". */
export type ExternalDropHandler = (transfer: DataTransfer, folderId: string | null) => void;

let handler: ExternalDropHandler | null = null;

/** Registers the handler (null removes it). Returns a function that removes it again. */
export function setExternalDropHandler(next: ExternalDropHandler | null): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** Passes a drop on. Returns false when nobody takes uploads. Call it synchronously from the drop event. */
export function dropExternalFiles(transfer: DataTransfer, folderId: string | null): boolean {
  if (!handler) return false;
  handler(transfer, folderId);
  return true;
}
