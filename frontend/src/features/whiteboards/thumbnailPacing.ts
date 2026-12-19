/**
 * @file thumbnailPacing.ts
 * @description When a board's thumbnail is rendered: after 5 s without edits, and for a large document (over 2 MB) at most once a minute. Pure, so it is tested without Excalidraw.
 * Used by: WhiteboardCanvas (through thumbnail.ts).
 */

/** How long editing must pause before a thumbnail is rendered (ms). */
export const THUMBNAIL_IDLE_MS = 5000;

/** A document larger than this is rendered at most once a minute: exporting a big board is expensive. */
export const LARGE_DOC_BYTES = 2 * 1024 * 1024;
export const LARGE_DOC_INTERVAL_MS = 60_000;

/** How long to wait before rendering a thumbnail, given the document's size and when the last one was rendered. */
export function thumbnailDelay(docBytes: number, lastRenderedAt: number, now: number): number {
  if (docBytes <= LARGE_DOC_BYTES) return THUMBNAIL_IDLE_MS;
  return Math.max(THUMBNAIL_IDLE_MS, lastRenderedAt + LARGE_DOC_INTERVAL_MS - now);
}
