/**
 * @file useShareTarget.ts
 * @description Receives files shared to the installed app: the service worker stashed them in Cache Storage; once someone is signed in with a workspace open, this takes them out, asks which folder they go to and hands them to the upload tray.
 *
 * Runs on every start, not only on `?share=1`: files shared while signed out wait for the next sign-in.
 * Used by: the app shell.
 */
import { useEffect } from 'react';
import { collectFromPaste } from '@/features/drive/upload/collect';
import { uploadManager } from '@/features/drive/upload/UploadManager';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { takeSharedFiles } from '@/sw/shareStash';

export function useShareTarget(): void {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspaceId);

  useEffect(() => {
    if (!workspaceId || typeof caches === 'undefined') return;
    // The take is destructive, so a run that outlives this effect (React Strict Mode mounts twice) still finishes.
    void takeSharedFiles(caches)
      .then((files) => {
        if (files.length === 0) return;
        useDestinationPickerStore.getState().requestUpload(files, (parent) => void uploadManager.add(collectFromPaste(files), { workspace: workspaceId, parent }));
      })
      .catch(() => undefined);
    const url = new URL(window.location.href);
    if (url.searchParams.has('share')) {
      url.searchParams.delete('share');
      window.history.replaceState(window.history.state, '', url);
    }
  }, [workspaceId]);
}
