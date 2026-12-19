/**
 * @file reconcile.ts
 * @description Brings the offline bucket in line with the user's marks: asks the server which files the marked items cover, downloads the blobs the device lacks (three at a time) and removes the ones no mark covers any more. Marks of a folder cover files added later, so running it again is what picks them up.
 *
 * Everything outside the algorithm (the API, the bucket, the index) is passed in, so the tests run it without a browser. A
 * listing that fails part-way never evicts: a file is removed only when the whole picture is known.
 * Used by: the offline store.
 */
import type { OfflineFile } from '@/api/offlineApi';
import type { Item } from '@/items/types';
import type { OfflineFileRow, OfflineMark } from './offlineIndex';

/** The bucket of downloaded blobs, by hash. */
export interface BlobBucket {
  keys(): Promise<string[]>;
  put(sha: string, response: Response): Promise<void>;
  delete(sha: string): Promise<void>;
}

export interface ReconcileDeps {
  listMarks(workspace: string): Promise<Item[]>;
  listFiles(itemId: string): AsyncIterable<OfflineFile[]>;
  download(sha: string): Promise<Response>;
  bucket: BlobBucket;
  /** The device's index, read and written as plain data. */
  index: {
    readMarks(workspace: string): Promise<OfflineMark[]>;
    writeMarks(workspace: string, marks: OfflineMark[]): Promise<void>;
    readFiles(workspace: string): Promise<OfflineFileRow[]>;
    putFile(row: OfflineFileRow): Promise<void>;
    deleteFile(id: string): Promise<void>;
    /** Whether a row of another workspace still needs the blob. */
    sharedElsewhere(sha: string, workspace: string): Promise<boolean>;
  };
}

export interface Progress {
  /** Files still to download in this run, and bytes already stored. */
  total: number;
  done: number;
  bytes: number;
}

export interface ReconcileResult {
  downloaded: number;
  removed: number;
  failed: number;
  /** Every marked item's listing was read to the end. */
  complete: boolean;
}

const CONCURRENCY = 3;

/** The index row of a downloaded file. */
function rowOf(workspace: string, file: OfflineFile, itemIds: string[]): OfflineFileRow {
  return { id: rowId(workspace, file.sha), workspace, sha: file.sha, size: file.size, name: file.name, mime: file.mime, itemIds, at: Date.now() };
}

export const rowId = (workspace: string, sha: string): string => `${workspace}:${sha}`;

/** Runs the jobs with at most `limit` in flight. */
async function inParallel<T>(items: readonly T[], limit: number, job: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      if (item !== undefined) await job(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export async function reconcile(workspace: string, deps: ReconcileDeps, onProgress: (progress: Progress) => void = () => undefined): Promise<ReconcileResult> {
  const marks = await deps.listMarks(workspace);
  await deps.index.writeMarks(
    workspace,
    marks.map((item) => ({ id: item.id, workspace, type: item.type, name: item.name })),
  );

  const wanted = new Map<string, OfflineFile>();
  const idsOf = new Map<string, string[]>();
  let complete = true;
  for (const mark of marks) {
    try {
      for await (const page of deps.listFiles(mark.id)) for (const file of page) {
          wanted.set(file.sha, file);
          idsOf.set(file.sha, [...(idsOf.get(file.sha) ?? []).filter((id) => id !== file.id), file.id]);
        }
    } catch {
      complete = false;
    }
  }

  const present = new Set(await deps.bucket.keys());
  const missing = [...wanted.values()].filter((file) => !present.has(file.sha));
  const progress: Progress = { total: missing.length, done: 0, bytes: 0 };
  onProgress({ ...progress });
  let failed = 0;
  let stopped = false;
  await inParallel(missing, CONCURRENCY, async (file) => {
    if (stopped) return;
    try {
      const response = await deps.download(file.sha);
      if (!response.ok) throw new Error(`download ${file.sha}: ${response.status}`);
      await deps.bucket.put(file.sha, response);
      await deps.index.putFile(rowOf(workspace, file, idsOf.get(file.sha) ?? [file.id]));
      progress.bytes += file.size;
    } catch (error) {
      failed++;
      // The device is full: more downloads would only fail the same way.
      if (error instanceof DOMException && error.name === 'QuotaExceededError') stopped = true;
    }
    progress.done++;
    onProgress({ ...progress });
  });

  // Files that were already in the bucket still need a row for this workspace.
  const rows = new Map((await deps.index.readFiles(workspace)).map((row) => [row.sha, row]));
  for (const file of wanted.values()) {
    const known = rows.get(file.sha);
    const ids = idsOf.get(file.sha) ?? [file.id];
    // Files that were already in the bucket need a row, and a row needs the current item ids (a copy may have joined it).
    if (present.has(file.sha) && (!known || known.itemIds.join() !== ids.join())) await deps.index.putFile(rowOf(workspace, file, ids));
  }

  let removed = 0;
  if (complete) {
    for (const row of rows.values()) {
      if (wanted.has(row.sha)) continue;
      await deps.index.deleteFile(row.id);
      if (!(await deps.index.sharedElsewhere(row.sha, workspace))) await deps.bucket.delete(row.sha);
      removed++;
    }
  }
  return { downloaded: missing.length - failed, removed, failed, complete };
}
