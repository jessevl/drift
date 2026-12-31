/**
 * @file UploadHost.tsx
 * @description Connects the window to the upload manager, once for the whole app: takes files dropped anywhere (the folder under the pointer, else the open folder), pasted files, brings back queued files after a reload, follows the network and the session, warns before the page is closed on files only it has, keeps the screen on while it sends, and shows the conflict dialog.
 *
 * Rendered by the app shell. Used by: the app shell.
 */
import { useEffect, useRef } from 'react';
import { onAuthChange } from '@/api/client';
import { ensurePhotosFolder } from '@/items/photosFolder';
import { setExternalDropHandler } from '@/lib/externalDrop';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { collectFromDrop, collectFromPaste } from './collect';
import { ConflictDialog } from './ConflictDialog';
import { MoveConflictDialog } from './MoveConflictDialog';
import { startUpload } from './startUpload';
import { uploadManager } from './UploadManager';
import { useKeepAwake } from './useKeepAwake';

/** Where files go when no folder is named. */
export interface UploadDestination {
  parent: string;
  name: string;
  /** In Photos the folder is the first Photos folder, made on first use, so it is found when the files are added. */
  photos?: boolean;
}

/** The folder id of a destination (Photos may have to make its folder first). */
const parentOf = (destination: UploadDestination): Promise<string> => (destination.photos ? ensurePhotosFolder() : Promise.resolve(destination.parent));

/** Elements where pasting means text, or something an editor handles itself (an image pasted on a whiteboard becomes part of the board). */
function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.closest('[data-whiteboard-root]') !== null || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

export function UploadHost({ getDestination }: { getDestination: () => UploadDestination }) {
  // Handlers are registered once and read the destination at the moment of the event.
  const destination = useRef(getDestination);
  useEffect(() => {
    destination.current = getDestination;
  }, [getDestination]);

  useEffect(() => {
    const workspace = () => useWorkspaceStore.getState().currentWorkspaceId;

    const unregister = setExternalDropHandler((transfer, folderId) => {
      const id = workspace();
      if (!id) return;
      // Entries are taken synchronously inside collectFromDrop; the walk continues after the event.
      void startUpload(id, collectFromDrop(transfer), folderId || parentOf(destination.current()));
    });

    const onPaste = (event: ClipboardEvent) => {
      const files = event.clipboardData?.files;
      const id = workspace();
      if (!files || files.length === 0 || !id || event.defaultPrevented || isEditable(event.target)) return;
      event.preventDefault();
      void startUpload(id, collectFromPaste(files), parentOf(destination.current()));
    };
    const onOffline = () => uploadManager.goOffline();
    const onOnline = () => uploadManager.goOnline();
    const onVisible = () => {
      if (document.visibilityState === 'visible') uploadManager.wake();
    };
    const onLeave = (event: BeforeUnloadEvent) => {
      // Only when it matters: what the device has comes back by itself.
      if (uploadManager.wouldLose()) event.preventDefault();
    };
    const offAuth = onAuthChange((valid) => {
      if (valid) uploadManager.signedIn();
    });

    window.addEventListener('paste', onPaste);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    window.addEventListener('beforeunload', onLeave);
    document.addEventListener('visibilitychange', onVisible);
    void uploadManager.restore().catch(() => undefined); // no storage: there is nothing to bring back
    return () => {
      unregister();
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('beforeunload', onLeave);
      document.removeEventListener('visibilitychange', onVisible);
      offAuth();
    };
  }, []);
  useKeepAwake();

  return (
    <>
      <ConflictDialog />
      <MoveConflictDialog />
    </>
  );
}
