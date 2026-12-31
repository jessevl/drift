/**
 * @file thumbnailsApi.ts
 * @description How many thumbnails the server still has to make in a workspace (`GET /api/media/pending`).
 * Based on docs/api/items.md
 * Used by: Photos (useNewThumbnails).
 */
import { pb } from "./client";

export async function fetchPendingThumbnails(workspace: string): Promise<number> {
  const response = await pb.send<{ thumbnails: number }>("/api/media/pending", { query: { workspace }, requestKey: null });
  return response.thumbnails;
}
