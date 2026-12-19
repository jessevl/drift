/**
 * @file memoryHrefs.ts
 * @description Where the memory routes live: a memory's story (the "See all" page is MEMORIES_HREF in lib/photosZoom).
 * Used by: PhotosView, MemoryRoutes.
 */

/** The path of a memory's story. */
export const memoryHref = (id: string): string =>
  `/drive/photos/memory/${encodeURIComponent(id)}`;
