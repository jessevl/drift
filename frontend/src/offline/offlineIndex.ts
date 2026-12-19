/**
 * @file offlineIndex.ts
 * @description What this device holds for "available offline": the marked items of each workspace (so badges and the manager work with no network) and one row per downloaded file. Kept apart from the sync database, which belongs to the sync engine.
 * Used by: the offline files manager, its store, Settings → Storage.
 */
import Dexie, { type Table } from 'dexie';

/** A file or folder the user marked. */
export interface OfflineMark {
  id: string;
  workspace: string;
  type: string;
  name: string;
}

/** A blob downloaded into the offline bucket, for one workspace. `id` is `workspace:sha`. */
export interface OfflineFileRow {
  id: string;
  workspace: string;
  sha: string;
  size: number;
  name: string;
  mime: string;
  /** The items this blob is the current content of (a blob can belong to several files). */
  itemIds: string[];
  at: number;
}

class OfflineIndexDB extends Dexie {
  marks!: Table<OfflineMark, string>;
  files!: Table<OfflineFileRow, string>;

  constructor() {
    super('drift-offline-files');
    this.version(1).stores({ marks: 'id, workspace', files: 'id, workspace, sha' });
    // 2: the viewers find a file's blob by its item id when the server cannot be asked.
    this.version(2).stores({ marks: 'id, workspace', files: 'id, workspace, sha, *itemIds' });
  }
}

export const offlineIndex = new OfflineIndexDB();

/** Bytes and file count held for the given rows (a blob shared by two workspaces counts once). */
export function usageOf(rows: readonly OfflineFileRow[]): { files: number; bytes: number } {
  const bySha = new Map<string, number>();
  for (const row of rows) bySha.set(row.sha, row.size);
  let bytes = 0;
  for (const size of bySha.values()) bytes += size;
  return { files: bySha.size, bytes };
}
