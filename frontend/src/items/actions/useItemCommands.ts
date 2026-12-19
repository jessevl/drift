/**
 * @file useItemCommands.ts
 * @description The things a user can do to items, as functions: open, rename, move, copy, duplicate, star, pin, tag, color, info, delete, download, paste. The context menu, the row menu, the selection pill and the keyboard shortcuts all call these, so they cannot drift apart.
 * Based on planneer@a73f6b2:frontend/src/hooks/usePageActions.tsx
 *
 * Commands that need a choice open a picker (destination, tag, color) and return; the rest run the operation.
 * Used by: itemMenu, SelectionPill, useItemShortcuts, the trash view.
 */
import { useMemo } from 'react';
import { useRouter } from '@tanstack/react-router';
import { toastError, toastSuccess } from '@frameer/components';
import { hrefOf } from '@/items/hrefs';
import { isPageFolder } from '@/items/pageFolders';
import type { Item } from '@/items/types';
import { useDriveStore } from '@/stores/driveStore';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { useClipboardStore } from '@/stores/clipboardStore';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useOfflineStore } from '@/stores/offlineStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { openInOfficeEditor } from '@/items/office/openInOfficeEditor';
import { useRenameStore } from '@/stores/renameStore';
import { useShareDialogStore } from '@/stores/shareDialogStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { useAlbumPickerStore } from '@/stores/albumPickerStore';
import { useImportRequestStore } from '@/stores/importRequestStore';
import { openRulesSheet } from '@/items/smart/openRulesSheet';
import { useVersionsRequestStore } from '@/stores/versionsRequestStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import type { PanelAnchor } from '../ui/anchor';
import { createFolderIn } from './createInContainer';
import { copyItemsTo, downloadItems, moveItemsTo, rememberClipboardToast, setColor, setStarred, trashItems } from './operations';
import { downloadMarkdown } from '@/api/downloadApi';
import { holdTitleKeys, releaseTitleKeys } from '@/lib/titleKeyHold';

export interface ItemCommands {
  /** Quick Look on a file, stepping through the folder it is in. */
  preview: (item: Item) => void;
  open: (item: Item) => void;
  openInNewTab: (item: Item) => void;
  /** Opens a file in the document editor (the file view shows the editor pane instead of the preview). */
  openInEditor: (item: Item) => void;
  rename: (item: Item) => void;
  moveTo: (items: readonly Item[]) => void;
  copyTo: (items: readonly Item[]) => void;
  /** Copies each item next to the original ("Make a copy"). */
  duplicate: (items: readonly Item[]) => void;
  /** Stars every item, or unstars them when all are starred already, with a toast and Undo unless `quiet` (the star button on a row); `favorite` words the toast as Photos' Favorites. */
  toggleStar: (items: readonly Item[], quiet?: boolean, favorite?: boolean) => void;
  tag: (items: readonly Item[], anchor: PanelAnchor) => void;
  color: (items: readonly Item[], anchor: PanelAnchor) => void;
  /** Sets the color of the items to a hue name ('' clears it); a page folder's color lives on its index page. */
  setColor: (items: readonly Item[], color: string) => void;
  /** Folders: make a folder inside and name it in place. */
  newFolderIn: (item: Item) => void;
  info: (item: Item) => void;
  /** Copies the item's address in the app and says so; an item with a public link is named as shared in the toast. */
  copyLink: (item: Item) => void;
  /** Opens the side panel on the item's full Versions page. */
  versions: (item: Item) => void;
  /** Opens the share dialog: links and (for folders) file requests. */
  share: (item: Item) => void;
  trash: (items: readonly Item[]) => void;
  download: (items: readonly Item[]) => void;
  /** Downloads the page as a Markdown file; a page folder exports its index page only (its subpages are not included). */
  exportMarkdown: (item: Item) => void;
  /** Stores the items as Archive.zip next to the first one (a server job with a progress toast). */
  compress: (items: readonly Item[]) => void;
  /** Unpacks a zip into a new folder next to it. */
  extract: (item: Item) => void;
  /** Marks files and folders "available offline", or removes the mark when all of them have it. */
  toggleOffline: (items: readonly Item[]) => void;
  demote: (item: Item) => void;
  /** Task lists: open the section manager. */
  manageSections: (item: Item) => void;
  /** Pages and page folders: add an empty subpage (a page becomes a page folder on its first). */
  addSubpage: (item: Item) => void;
  /** Smart folders: open the rule editor. */
  editRules: (item: Item) => void;
  /** Folders: make a smart folder that looks inside this one. */
  newSmartInside: (item: Item) => void;
  /** Photos and videos: open the album picker for them. */
  addToAlbum: (items: readonly Item[]) => void;
  /** Spreadsheets and CSV files: open the bases import with the file, for a new base next to it. */
  importAsBase: (item: Item) => void;
  /** Task lists: delete the list's completed tasks (the toast offers Undo). */
  clearCompleted: (item: Item) => void;
  /** Cmd+C / Cmd+X: remember the items for a paste. */
  stash: (items: readonly Item[], mode: 'copy' | 'cut') => void;
  /** Cmd+V: copy or move the stashed items into a folder. */
  paste: (folderId: string) => void;
}

/** Whether every item is flagged. */
function allFlagged(items: readonly Item[], flag: 'starred'): boolean {
  const states = useItemStateStore.getState().byItem;
  return items.length > 0 && items.every((item) => states[item.id]?.[flag] === true);
}

export function useItemCommands(): ItemCommands {
  const router = useRouter();

  return useMemo<ItemCommands>(() => {
    const failed = (what: string) => (error: unknown) => toastError(error instanceof Error ? error.message : what);
    return {
      preview: (item) => {
        const siblings = useDriveStore.getState().listing(item.parent).rows.map((row) => row.item);
        useQuickLookStore.getState().openFor(siblings.some((sibling) => sibling.id === item.id) ? siblings : [item], item.id);
      },
      open: (item) => router.history.push(hrefOf(item)),
      openInEditor: (item) => openInOfficeEditor(item.id, (href) => router.history.push(href)),
      openInNewTab: (item) => {
        window.open(hrefOf(item), '_blank', 'noopener');
      },
      rename: (item) => useRenameStore.getState().start(item.id, useItemMenuStore.getState().overlay?.surface),
      moveTo: (items) => useDestinationPickerStore.getState().request('move', [...items]),
      copyTo: (items) => useDestinationPickerStore.getState().request('copy', [...items]),
      duplicate: (items) => {
        // One request per folder the items are in: a copy lands next to its original.
        const byParent = new Map<string, Item[]>();
        for (const item of items) byParent.set(item.parent, [...(byParent.get(item.parent) ?? []), item]);
        for (const [parent, group] of byParent) void copyItemsTo(group, parent);
      },
      toggleStar: (items, quiet, favorite) => void setStarred(items, !allFlagged(items, 'starred'), quiet, favorite),
      tag: (items, anchor) => useItemMenuStore.getState().open('tag', [...items], anchor),
      // A page folder's icon and color live on its index page, where the page's own hero sets them, so the two never disagree.
      color: (items, anchor) => {
        const byId = useItemsStore.getState().byId;
        useItemMenuStore.getState().open('color', items.map((item) => (isPageFolder(item) ? (byId[item.index] ?? item) : item)), anchor);
      },
      setColor: (items, color) => {
        const byId = useItemsStore.getState().byId;
        void setColor(items.map((item) => (isPageFolder(item) ? (byId[item.index] ?? item) : item)), color);
      },
      newFolderIn: (item) => void createFolderIn(item.id),
      info: (item) => {
        useSelectionStore.getState().select({ type: item.type, id: item.id });
        useNavigationStore.getState().setSidePanelOpen(true);
      },
      copyLink: (item) => {
        // The copy runs inside the click; the sharing lookup that decides the wording comes after.
        const address = `${window.location.origin}${hrefOf(item)}`;
        void navigator.clipboard.writeText(address).then(
          async () => {
            const { fetchItemLinks } = await import('@/api/sharingApi');
            const shared = await fetchItemLinks(item.id).then((links) => links.some((link) => link.status === 'active'), () => false);
            toastSuccess(shared ? 'Link copied. This item is shared by a public link; this address opens it for workspace members.' : 'Link copied. It opens for workspace members.');
          },
          failed('Could not copy the link'),
        );
      },
      versions: (item) => {
        // A page folder keeps its history in its index page.
        const target = item.type === 'folder' && item.index !== '' ? useItemsStore.getState().byId[item.index] ?? item : item;
        useSelectionStore.getState().select({ type: target.type, id: target.id });
        useVersionsRequestStore.getState().request(target.id);
        useNavigationStore.getState().setSidePanelOpen(true);
      },
      share: (item) => useShareDialogStore.getState().open(item),
      trash: (items) => {
        useSelectionStore.getState().clearSelection();
        void trashItems(items);
      },
      download: (items) => void downloadItems(items),
      exportMarkdown: (item) => {
        const isFolder = item.type === 'folder';
        downloadMarkdown(isFolder ? item.index : item.id);
        if (isFolder) toastSuccess('Exporting this page as Markdown. A page with subpages exports the page itself; its subpages are not included.');
      },
      // The archive calls load when used: most sessions never compress anything.
      compress: (items) => void import('@/api/archiveApi').then((m) => m.compressItems(items.map((item) => item.id))).catch(failed('Could not make the archive')),
      extract: (item) => void import('@/api/archiveApi').then((m) => m.extractItem(item.id)).catch(failed('Could not extract the archive')),
      toggleOffline: (items) => {
        const workspace = useWorkspaceStore.getState().currentWorkspaceId;
        if (!workspace) return;
        const { marks, setOffline } = useOfflineStore.getState();
        const enable = !items.every((item) => marks[item.id] !== undefined);
        void setOffline(workspace, items, enable);
        // A base's rows are not files: the mark also copies them to the device (up to 50,000).
        if (enable) void import('@/sync/bases/offlineCopy').then((m) => m.keepBasesOffline(items));
      },
      demote: (item) => void useItemsStore.getState().demoteItem(item.id).catch(failed('Could not turn the folder back into a page')),
      addSubpage: (item) => {
        // The keys typed while the subpage is made wait for its title.
        holdTitleKeys();
        // A page folder's pages hang off its index page.
        useItemsStore
          .getState()
          .addSubpage(isPageFolder(item) ? item.index : item.id, 'Untitled')
          .then((created) => {
            // The new subpage opens with the caret in its title.
            router.history.push(hrefOf(created));
            useRenameStore.getState().start(created.id, 'stage');
          })
          .catch((error: unknown) => {
            releaseTitleKeys();
            failed('Could not add the subpage')(error);
          });
      },
      manageSections: (item) => useTaskUiStore.getState().openSectionManager(item.id),
      editRules: (item) => {
        openRulesSheet(item);
        router.history.push(hrefOf(item));
      },
      newSmartInside: (item) => void import('@/features/smart/createSmart').then((m) => m.createSmartFolder({ scopeFolder: item.id })).then((smart) => router.history.push(hrefOf(smart))).catch(failed('Could not make the smart folder')),
      addToAlbum: (items) => useAlbumPickerStore.getState().request(items),
      importAsBase: (item) => useImportRequestStore.getState().open({ itemId: item.id, name: item.name, parent: item.parent }),
      clearCompleted: (item) => useTasksStore.getState().clearCompletedTasks(item.id),
      stash: (items, mode) => {
        useClipboardStore.getState().set([...items], mode);
        // Without a word the copy was invisible until the paste.
        const what = items.length === 1 && items[0] ? `“${items[0].name}”` : `${items.length} items`;
        rememberClipboardToast(toastSuccess(`${mode === 'copy' ? 'Copied' : 'Cut'} ${what}`));
      },
      paste: (folderId) => {
        const { items, mode, clear } = useClipboardStore.getState();
        if (items.length === 0) return;
        if (mode === 'cut') {
          void moveItemsTo(items, folderId);
          clear();
        } else void copyItemsTo(items, folderId);
      },
    };
  }, [router]);
}
