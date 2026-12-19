/**
 * @file emptyStates.ts
 * @description What an empty listing says: one sentence and one action, chosen by the kind of container (the workspace root, a folder, a page folder), and a separate message when filters hide everything.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageCollection.tsx (the empty collection state)
 *
 * Used by: ChildrenView, EmptyView.
 */
import { FilePlus2, FolderPlus, Upload, type LucideIcon } from '@/items/icons/lucide';
import type { ItemType } from '@/generated/itemTypes';

/** What the action of an empty state creates. */
export interface EmptyState {
  text: string;
  action: { label: string; icon: LucideIcon; create: ItemType };
  /** A second way to fill the folder: files from this device. */
  upload?: { label: string; icon: LucideIcon };
}

const UPLOAD = { label: 'Upload files', icon: Upload };

/** The empty state of a container: the root has no item (null); a page folder has an index. */
export function emptyStateFor(container: { index: string } | null): EmptyState {
  if (container === null) {
    return { text: 'Your drive is empty. Folders keep everything in its place.', action: { label: 'New folder', icon: FolderPlus, create: 'folder' }, upload: UPLOAD };
  }
  if (container.index) {
    return { text: 'No subpages yet. Subpages sit under this page.', action: { label: 'Add subpage', icon: FilePlus2, create: 'page' } };
  }
  return { text: 'This folder is empty. Pages, task lists and files you add show up here.', action: { label: 'New page', icon: FilePlus2, create: 'page' }, upload: UPLOAD };
}
