/**
 * @file offlineContent.ts
 * @description What a viewer needs to open a file when the server cannot be asked: the hash, type, size and name of a file this device holds for offline use, read from the device's index by item id.
 * Used by: useFileSource (the file view and Quick Look).
 */
import type { FileContent } from '@/api/previewApi';
import { offlineIndex } from './offlineIndex';

/** The content of an offline file, or null when this device does not hold it. */
export async function offlineContentOf(itemId: string): Promise<FileContent | null> {
  try {
    const row = await offlineIndex.files.where('itemIds').equals(itemId).first();
    return row ? { sha: row.sha, mime: row.mime, size: row.size, name: row.name, version: '', thumbs: {} } : null;
  } catch {
    return null;
  }
}
