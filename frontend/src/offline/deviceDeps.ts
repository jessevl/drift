/**
 * @file deviceDeps.ts
 * @description The browser side of the offline manager: the `drift-offline-files` bucket in Cache Storage (keyed like the service worker's blob requests, so it serves them), the Dexie index, and an authenticated download that the worker does not copy into its runtime bucket.
 * Used by: the offline store, Settings → Storage.
 */
import { fetchOfflineMarks, offlineFilesOf } from '@/api/offlineApi';
import { pb } from '@/api/client';
import { BLOB_CACHE, OFFLINE_FILES_CACHE, SKIP_CACHE_HEADER } from '@/sw/cacheNames';
import { offlineIndex } from './offlineIndex';
import type { BlobBucket, ReconcileDeps } from './reconcile';

const keyOf = (sha: string): string => `${window.location.origin}/api/blobs/${sha}`;
const shaOf = (url: string): string => url.slice(url.lastIndexOf('/') + 1);

const bucket: BlobBucket = {
  async keys() {
    const cache = await caches.open(OFFLINE_FILES_CACHE);
    return (await cache.keys()).map((request) => shaOf(new URL(request.url).pathname));
  },
  async put(sha, response) {
    const cache = await caches.open(OFFLINE_FILES_CACHE);
    await cache.put(keyOf(sha), response);
  },
  async delete(sha) {
    const cache = await caches.open(OFFLINE_FILES_CACHE);
    await cache.delete(keyOf(sha));
  },
};

export const deviceDeps: ReconcileDeps = {
  listMarks: fetchOfflineMarks,
  listFiles: offlineFilesOf,
  download: (sha) => fetch(`/api/blobs/${sha}`, { headers: { Authorization: pb.authStore.token, [SKIP_CACHE_HEADER]: '1' } }),
  bucket,
  index: {
    readMarks: (workspace) => offlineIndex.marks.where('workspace').equals(workspace).toArray(),
    async writeMarks(workspace, marks) {
      await offlineIndex.transaction('rw', offlineIndex.marks, async () => {
        await offlineIndex.marks.where('workspace').equals(workspace).delete();
        await offlineIndex.marks.bulkPut(marks);
      });
    },
    readFiles: (workspace) => offlineIndex.files.where('workspace').equals(workspace).toArray(),
    putFile: async (row) => {
      await offlineIndex.files.put(row);
    },
    deleteFile: (id) => offlineIndex.files.delete(id),
    async sharedElsewhere(sha, workspace) {
      const rows = await offlineIndex.files.where('sha').equals(sha).toArray();
      return rows.some((row) => row.workspace !== workspace);
    },
  },
};

/** Deletes every download and the runtime bucket of looked-at blobs, and forgets the index. */
export async function clearDeviceFiles(): Promise<void> {
  await Promise.all([caches.delete(OFFLINE_FILES_CACHE), caches.delete(BLOB_CACHE), offlineIndex.files.clear(), offlineIndex.marks.clear()]);
}
