/**
 * @file documentSource.ts
 * @description What the page's helpers around the editor (the outline, other people's cursors) need of it: its blocks as the stored
 * block map, and a way to hear of each change.
 * Used by: outline/outlineStore, presence/RemoteCursors, page-editor's PageSurface.
 */

export interface DocumentSource {
  /** The document's blocks as the stored block map (`{ id: { id, type, meta, value } }`). */
  read: () => Readonly<Record<string, unknown>>;
  /** Calls `listener` after each change to the document; returns the function that stops it. */
  subscribe: (listener: () => void) => () => void;
}
