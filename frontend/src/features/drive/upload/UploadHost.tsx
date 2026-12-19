/**
 * @file UploadHost.tsx
 * @description Connects the window to the upload manager, once for the whole app: takes files dropped anywhere (the folder under the pointer, else the open folder), pasted files, brings back queued files after a reload, follows the network, and shows the conflict dialog.
 *
 * Rendered by the app shell. Used by: the app shell.
 */
import { useEffect, useRef } from 'react';
import { ensurePhotosFolder } from '@/items/photosFolder';
import { setExternalDropHandler } from '@/lib/externalDrop';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { collectFromDrop, collectFromPaste } from './collect';
import { ConflictDialog } from './ConflictDialog';
import { MoveConflictDialog } from './MoveConflictDialog';
import { uploadManager } from './UploadManager';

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
      const parent = folderId ? Promise.resolve(folderId) : parentOf(destination.current());
      void Promise.all([collectFromDrop(transfer), parent]).then(([picked, folder]) => uploadManager.add(picked, { workspace: id, parent: folder }));
    });

    const onPaste = (event: ClipboardEvent) => {
      const files = event.clipboardData?.files;
      const id = workspace();
      if (!files || files.length === 0 || !id || event.defaultPrevented || isEditable(event.target)) return;
      event.preventDefault();
      const picked = collectFromPaste(files);
      void parentOf(destination.current()).then((parent) => uploadManager.add(picked, { workspace: id, parent }));
    };
    const onOffline = () => uploadManager.goOffline();
    const onOnline = () => uploadManager.goOnline();

    window.addEventListener('paste', onPaste);
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    void uploadManager.restore();
    return () => {
      unregister();
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  return (
    <>
      <ConflictDialog />
      <MoveConflictDialog />
    </>
  );
}
