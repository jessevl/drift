/**
 * @file restoreFileVersion.ts
 * @description Restores an older version of a file at once and offers Undo in the toast: a restore only adds the old version again as the newest, so nothing is lost and nothing is asked first. Undo restores the version that was current before, through the toast registry, so Ctrl+Z works while the toast shows.
 * Used by: VersionsTab (the Info pane's versions) and Quick Look's version scrubber.
 */
import { toastError } from '@frameer/components';
import { restoreVersion, type FileVersion } from '@/api/versionsApi';
import { addUndoToast } from '@/items/actions/toastUndo';
import { versionsChanged } from './syncFileItem';

interface RestoreArgs {
  fileId: string;
  /** The version to bring back, and its number (1 for the oldest). */
  version: FileVersion;
  number: number;
  /** The version that is current now: Undo restores it. */
  current: FileVersion | undefined;
  /** Receives the list after the restore and after the undo. */
  onList: (list: FileVersion[]) => void;
  /** The API call; a parameter so tests can supply it. */
  restore?: (fileId: string, versionId: string) => Promise<FileVersion[]>;
}

/** Resolves true when the restore went through; a failure shows its own toast. */
export async function restoreFileVersion({ fileId, version, number, current, onList, restore = restoreVersion }: RestoreArgs): Promise<boolean> {
  try {
    const list = await restore(fileId, version.id);
    versionsChanged(fileId, list);
    onList(list);
    addUndoToast({
      message: `Restored v${number} as the newest`,
      undo: () => {
        if (!current) return;
        restore(fileId, current.id).then((back) => {
          versionsChanged(fileId, back);
          onList(back);
        }, () => toastError('Could not undo the restore'));
      },
    });
    return true;
  } catch {
    toastError('Could not restore the version');
    return false;
  }
}
