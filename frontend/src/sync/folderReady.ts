/**
 * @file folderReady.ts
 * @description Waits until the server knows a folder that was made on this device. Folders exist here first and reach the server through the sync queue, so an upload into one that was made a moment ago (or offline) would be told that there is no such folder.
 * Used by: features/drive/upload/uploadDeps.ts.
 */
import { offlineDb } from './offlineDb';

const LOOK_EVERY_MS = 150;

/** False when the folder still waits in the queue after `patience` ms. True for a folder nothing is queued for, also when the server refused it: the upload then says why. */
export async function folderReady(folder: string, patience = 10_000): Promise<boolean> {
  const until = Date.now() + patience;
  while (folder !== '') {
    const waiting = await offlineDb.syncQueue.where('recordId').equals(folder).filter((op) => op.operation === 'create').count();
    if (waiting === 0) return true;
    if (Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
  }
  return true;
}
