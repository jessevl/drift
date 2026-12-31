/**
 * @file startUpload.ts
 * @description Hands what the user dropped, pasted or picked to the upload manager: shows that the files are being listed, which takes a while for a big folder, and says so when something could not be read or the folder could not be found.
 * Used by: the upload host, the file picker.
 */
import { toastError, toastWarning } from '@frameer/components';
import { useUploadStore } from '@/stores/uploadStore';
import type { Picked } from './collect';
import { uploadManager } from './UploadManager';

export async function startUpload(workspace: string, picked: Picked | Promise<Picked>, parent: string | Promise<string>): Promise<void> {
  const { collect } = useUploadStore.getState();
  collect(1);
  let ready: [Picked, string];
  try {
    ready = await Promise.all([picked, parent]);
  } catch {
    toastError('The upload could not start. Check the connection and add the files again.');
    return;
  } finally {
    collect(-1);
  }
  const [files, folder] = ready;
  const { unreadable = 0 } = files;
  if (unreadable > 0) toastWarning(unreadable === 1 ? '1 file could not be read and was left out' : `${unreadable.toLocaleString()} files could not be read and were left out`);
  await uploadManager.add(files, { workspace, parent: folder });
}
