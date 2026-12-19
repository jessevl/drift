/**
 * @file createInContainer.ts
 * @description Makes a folder in a container and starts renaming it in place (Cmd+Shift+N, the empty state's action). The name is "New folder"; the server adds a number when one is taken.
 *
 * Used by: ChildrenView.
 */
import { toastError } from '@frameer/components';
import { useItemsStore } from '@/stores/itemsStore';
import { useRenameStore } from '@/stores/renameStore';

/** Creates a folder in `parentId` ('' is the workspace root) and puts its name in edit mode. */
export async function createFolderIn(parentId: string): Promise<void> {
  try {
    const folder = await useItemsStore.getState().createItem({ type: 'folder', name: 'New folder', parent: parentId });
    useRenameStore.getState().start(folder.id);
  } catch (error) {
    toastError(error instanceof Error ? error.message : 'Could not create the folder');
  }
}
