/**
 * @file uploadToDrive.ts
 * @description Uploads one file into the drive through the regular upload pipeline (tray, resumable uploads, name conflicts) and resolves with the file item it became, so a caller such as the page editor can use it straight away.
 *
 * The upload manager lives in the drive feature; it is loaded on demand here so the editor goes through `items` rather than importing a feature.
 * Used by: the page editor's "Upload a file" in the embed picker.
 */
import { FINISHED, useUploadStore, type UploadTask } from '@/stores/uploadStore';

/** Resolves with the item a task created or replaced; rejects when the task ended without one. */
export function itemOfTask(taskId: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const settle = (task: UploadTask | undefined): boolean => {
      if (!task) {
        reject(new Error('The upload was removed'));
        return true;
      }
      if (!FINISHED.has(task.status)) return false;
      if (task.itemId && (task.status === 'done' || task.status === 'skipped')) resolve(task.itemId);
      else reject(new Error(task.error ?? 'The upload did not finish'));
      return true;
    };
    if (settle(useUploadStore.getState().tasks[taskId])) return;
    const unsubscribe = useUploadStore.subscribe((state) => {
      if (settle(state.tasks[taskId])) unsubscribe();
    });
  });
}

/** Uploads `file` into `parent` ('' is the root) and resolves with the new file's item id. */
export async function uploadFileToDrive(file: File, target: { workspace: string; parent: string }): Promise<string> {
  const { uploadManager } = await import('@/features/drive/upload/UploadManager');
  const before = new Set(useUploadStore.getState().order);
  await uploadManager.add({ files: [{ file, dir: '' }], dirs: [] }, target);
  const { order, tasks } = useUploadStore.getState();
  const taskId = order.find((id) => !before.has(id) && tasks[id]?.name === file.name && tasks[id]?.size === file.size);
  if (!taskId) throw new Error('The upload could not be started');
  return itemOfTask(taskId);
}
