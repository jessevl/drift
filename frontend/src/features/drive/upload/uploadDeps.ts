/**
 * @file uploadDeps.ts
 * @description Everything outside the upload manager it works with (the endpoints, the device's storage, the session, the clock of the network), in one place so tests can replace it.
 * Used by: the upload manager.
 */
import { createTusUpload, ensureFolders } from '@/api/uploadsApi';
import { knownFiles, serverAnswers, uploadBatch } from '@/api/uploadBatch';
import { folderReady } from '@/sync/folderReady';
import type { QueuedFile } from '@/sync/offlineDb';
import { amendDriveFiles, noteDriveFiles, queueDriveFile, removeQueuedDriveFiles, sha256Hex } from '@/sync/uploadQueue';
import type { CheckDeps } from './checkAhead';
import type { CopyDeps } from './deviceCopies';
import { createUploadSession, type UploadSession } from './uploadSession';

export interface UploadDeps extends CopyDeps, CheckDeps {
  /** Waits for a folder that was made on this device and has yet to reach the server; false when that takes too long. */
  folderReady: (folder: string) => Promise<boolean>;
  ensureFolders: typeof ensureFolders;
  postBatch: typeof uploadBatch;
  createTusUpload: typeof createTusUpload;
  /** The files that wait on this device and belong to no other open tab. */
  listPersisted: () => Promise<QueuedFile[]>;
  session: Omit<UploadSession, 'claim'>;
  /** Whether the server answers. */
  probe: () => Promise<boolean>;
  /** Whether the file can still be read where it was picked. */
  readable: (file: File) => Promise<boolean>;
}

async function room(): Promise<number> {
  const { quota, usage } = (await navigator.storage?.estimate?.()) ?? {};
  return quota === undefined ? Infinity : quota - (usage ?? 0);
}

async function readable(file: File): Promise<boolean> {
  try {
    await file.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

export function createUploadDeps(): UploadDeps {
  const session = createUploadSession();
  return {
    folderReady: (folder) => folderReady(folder),
    ensureFolders,
    postBatch: uploadBatch,
    createTusUpload,
    note: noteDriveFiles,
    persist: queueDriveFile,
    unpersist: removeQueuedDriveFiles,
    amend: amendDriveFiles,
    room,
    listPersisted: session.claim,
    session,
    known: knownFiles,
    hash: async (file) => (globalThis.crypto?.subtle ? sha256Hex(await file.arrayBuffer()) : null),
    probe: serverAnswers,
    readable,
    isOnline: () => typeof navigator === 'undefined' || navigator.onLine,
  };
}
