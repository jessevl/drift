/**
 * @file pickFiles.ts
 * @description Opens the browser's file or folder chooser from the create menu and hands the choice to the upload manager. The input is created on the spot, because only a call made inside the click may open the chooser.
 * Used by: the create menu.
 */
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { collectFromInput } from './collect';
import { uploadManager } from './UploadManager';

/** Asks for files, for a folder, or for a photo taken now (its files arrive with their relative paths), and uploads them into `parent`. */
export function pickAndUpload(kind: 'files' | 'folder' | 'camera', parent: string | (() => Promise<string>)): void {
  const workspace = useWorkspaceStore.getState().currentWorkspaceId;
  if (!workspace) return;

  const input = document.createElement('input');
  input.type = 'file';
  input.hidden = true;
  input.setAttribute('aria-hidden', 'true');
  input.tabIndex = -1;
  if (kind === 'files') input.multiple = true;
  else if (kind === 'camera') {
    // The phone's camera opens straight to a shot (a letter, a receipt); other browsers fall back to the picture chooser.
    input.accept = 'image/*';
    input.setAttribute('capture', 'environment');
  } else input.webkitdirectory = true;

  const cleanup = () => input.remove();
  input.addEventListener('change', () => {
    if (input.files && input.files.length > 0) {
      const picked = collectFromInput(input.files);
      void (typeof parent === 'string' ? Promise.resolve(parent) : parent()).then((folder) => uploadManager.add(picked, { workspace, parent: folder }));
    }
    cleanup();
  });
  input.addEventListener('cancel', cleanup);
  document.body.appendChild(input);
  input.click();
}
