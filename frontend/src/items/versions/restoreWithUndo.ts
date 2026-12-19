/**
 * @file restoreWithUndo.ts
 * @description Restores a page version and offers Undo in the toast: the server saved the current page as a restore point first, and Undo restores that.
 * Used by: VersionConfirmModal.
 */
import { toastError, toastSuccess } from '@frameer/components';
import { restorePageVersion, type PageVersion } from '@/api/pageVersionsApi';
import { versionName } from './versionFormat';

/**
 * Restores the version, then offers Undo: the server saved the current page as a restore point first, and Undo restores that.
 * Resolves when the restore has finished (also when it failed, with a toast).
 */
export async function restoreWithUndo(itemId: string, version: PageVersion, onChanged: () => void): Promise<void> {
  try {
    const restorePoint = await restorePageVersion(itemId, version.id);
    onChanged();
    toastSuccess('Restored', () => {
      void restorePageVersion(itemId, restorePoint)
        .then(() => {
          onChanged();
          toastSuccess(`Back to the page before “${versionName(version)}”`);
        })
        .catch(() => toastError('Could not undo the restore'));
    });
  } catch {
    toastError('Could not restore the version');
  }
}

