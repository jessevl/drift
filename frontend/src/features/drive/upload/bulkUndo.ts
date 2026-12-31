/**
 * @file bulkUndo.ts
 * @description The Undo a bulk answer to name conflicts offers once the files are in ("Apply to all" with Replace or Keep both): Replace puts the previous version back as the newest of each replaced file, Keep both moves the new copies to the trash. Runs a few requests at a time so 200 files do not stall the tab.
 * Used by: UploadManager (when the last file of a bulk answer is done).
 */
import { listVersions, restoreVersion } from '@/api/versionsApi';
import { useItemsStore } from '@/stores/itemsStore';
import type { UploadTask } from '@/stores/uploadStore';
import { addUndoToast } from '@/items/actions/toastUndo';
import { toastError } from '@frameer/components';

const PARALLEL = 4;

async function each<T>(list: readonly T[], work: (entry: T) => Promise<unknown>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, list.length) }, async () => {
      while (next < list.length) {
        const entry = list[next++] as T;
        await work(entry);
      }
    }),
  );
}

/** Puts back the version each file had before the replace (the one under the newest). */
export async function undoReplace(itemIds: readonly string[]): Promise<void> {
  await each(itemIds, async (id) => {
    const versions = await listVersions(id);
    const previous = versions[1];
    if (previous) await restoreVersion(id, previous.id);
  });
}

/** Moves the copies a Keep both made to the trash. */
export async function undoKeepBoth(itemIds: readonly string[]): Promise<void> {
  await each(itemIds, (id) => useItemsStore.getState().trashItem(id));
}

/** Offers Undo for a finished "Apply to all", for the files the answer touched. */
export function offerBulkUndo(choice: 'replace' | 'suffix', tasks: readonly UploadTask[]): void {
  const itemIds = tasks.flatMap(({ status, itemId, conflict, name, finalName }) => (status === 'done' && itemId && conflict === choice && (choice === 'replace' || (finalName && finalName !== name)) ? [itemId] : []));
  if (itemIds.length < 2) return;
  const count = `${itemIds.length} files`;
  addUndoToast({
    message: choice === 'replace' ? `Replaced ${count}` : `Kept both for ${count}`,
    undo: () => {
      const run = choice === 'replace' ? undoReplace : undoKeepBoth;
      run(itemIds).catch(() => toastError('Could not undo everything'));
    },
    duration: 12000,
  });
}
