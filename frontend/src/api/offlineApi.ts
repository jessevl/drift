/**
 * @file offlineApi.ts
 * @description Typed calls for "available offline": the items the user marked, the files a mark covers, and the mark itself.
 * Based on docs/api/home.md ("Available offline")
 *
 * Used by: the offline files manager and its store.
 */
import { toItem } from './itemsApi';
import { postItemState } from './homeApi';
import { pb } from './client';
import type { Item } from '@/items/types';

/** One file a device keeps: `sha` names the blob in `GET /api/blobs/{sha}`. */
export interface OfflineFile {
  id: string;
  name: string;
  path: string;
  size: number;
  mime: string;
  updated: string;
  sha: string;
}

/** The files and folders the user marked in a workspace. */
export async function fetchOfflineMarks(workspace: string): Promise<Item[]> {
  const response = await pb.send<{ items: Record<string, unknown>[] }>(`/api/me/offline?workspace=${encodeURIComponent(workspace)}&limit=100`, {});
  return response.items.map(toItem);
}

/** Every file below a folder (or the file itself), a page at a time. */
export async function* offlineFilesOf(itemId: string): AsyncGenerator<OfflineFile[]> {
  let cursor = '';
  for (;;) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    const page = await pb.send<{ files: OfflineFile[]; nextCursor: string | null }>(`/api/items/${itemId}/offline-files${query}`, {});
    yield page.files;
    if (!page.nextCursor) return;
    cursor = page.nextCursor;
  }
}

/** Marks or unmarks an item. */
export async function saveOffline(itemId: string, offline: boolean): Promise<void> {
  await postItemState(itemId, { offline });
}
