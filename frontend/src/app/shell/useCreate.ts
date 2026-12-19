/**
 * @file useCreate.ts
 * @description Runs the create actions: makes the item in the right folder through the items store, then opens it. A create from the create sheet or panel names its place (a page that is not a page folder yet becomes one first), is remembered as a recent place and as the "add again" of the + button, and says where it went in a toast whose Change opens Move (not a page: it opens at once, its title taking the keys typed meanwhile, `titleKeyHold`).
 * Used by: the create button, the create sheet and panel, the panes' "+" buttons, the command palette.
 */
import { useCallback, useEffect, useRef } from 'react';
import { toastError, toastSuccessWithAction } from '@frameer/components';
import { createOfficeDocument } from '@/api/officeApi';
import { ensurePhotosFolder } from '@/items/photosFolder';
import { pickAndUpload } from '@/features/drive/upload/pickFiles';
import { baseName, isContainerType } from '@/items/registry';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { useRenameStore } from '@/stores/renameStore';
import { useSmartGalleryStore } from '@/stores/smartGalleryStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { useRecentPlacesStore } from '@/stores/recentPlacesStore';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import type { Item } from '@/items/types';
import { getTodayISO } from '@/lib/dateUtils';
import { useRouterNavigation } from '../useRouterNavigation';
import { markFreshPage } from '@/lib/freshPages';
import { holdTitleKeys, releaseTitleKeys } from '@/lib/titleKeyHold';
import { createMenu, createTarget, DEFAULT_DOCS, DEFAULT_NAMES, mainActionOf, type CreateMenuEntry } from './createActions';
import type { CreatePlace } from './createPlaces';
import { itemIdOfPath } from './views';

export interface RunOptions {
  /** The folder to make it in ('' is the root); otherwise it follows from where the person is. */
  parent?: string;
  /** A place from the create sheet; wins over `parent`. */
  place?: CreatePlace;
}

/** Says where a new item went, with Change (Move) at hand. */
function announce(item: Item, entry: CreateMenuEntry, where: string) {
  toastSuccessWithAction(`${entry.label} added ${where}`, { label: 'Change', onClick: () => useDestinationPickerStore.getState().request('move', [item]) });
}

/** Whether a folder is being made right now (see `run`). */
let folderPending = false;

/** The folder a place makes things in: a plain page first becomes a page folder. */
async function parentOfPlace(place: CreatePlace): Promise<string> {
  if (place.parent !== undefined) return place.parent;
  if (place.pageId) return useItemsStore.getState().ensurePageFolder(place.pageId);
  return '';
}
export function useCreate() {
  const nav = useRouterNavigation();
  const { pathname } = nav;
  // `run` stays one function for the life of the component (the docked bar's tools list depends on it), so it reads the route from here.
  const here = useRef({ pathname, nav });
  useEffect(() => {
    here.current = { pathname, nav };
  });

  const run = useCallback(
    async (entry: CreateMenuEntry, options?: RunOptions) => {
      const { pathname, nav } = here.current;
      const store = useItemsStore.getState();
      const snapshot = selectSnapshot(store);
      const place = options?.place;
      const workspace = useWorkspaceStore.getState().currentWorkspaceId;
      // A new page opens with its title taking the typing; the keys typed while it is made and opened wait for the title.
      if (entry.type === 'page') holdTitleKeys();
      try {
        // The caller may name the place (the create sheet) or the folder (Home's tiles); otherwise it follows from where the user is.
        // Only native types make a page folder out of a plain page; uploads and tasks are handled below without one.
        const parent = place && entry.type !== 'task' ? await parentOfPlace(place) : (options?.parent ?? createTarget(pathname, snapshot).parent);
        if (place && workspace && entry.type !== 'task') useRecentPlacesStore.getState().recordAdd(workspace, { entry: { id: entry.id, label: entry.label, type: entry.type }, parent });
        if (entry.type === 'upload' || entry.type === 'upload-folder' || entry.type === 'camera') {
          // Uploads go to the open folder in the drive, and to the root from the other views (their system folders stay theirs).
          const destination = createTarget(pathname, snapshot);
          pickAndUpload(entry.type === 'upload' ? 'files' : entry.type === 'camera' ? 'camera' : 'folder', place ? parent : (options?.parent ?? (destination.view === 'photos' ? ensurePhotosFolder : destination.view === 'drive' ? destination.parent : '')));
          return;
        }

        if (entry.type === 'task') {
          // A task is made in the create dialog, which starts from where the user is: a list, today.
          const itemId = itemIdOfPath(pathname);
          const open = itemId ? snapshot.byId[itemId] : undefined;
          const today = pathname.startsWith('/tasks/today') ? getTodayISO() : undefined;
          useTaskUiStore.getState().openCreate({ ...(open?.type === 'tasks' ? { list: open.id } : {}), ...(today ? { dueDate: today } : {}) });
          return;
        }

        if (entry.type === 'office-docx' || entry.type === 'office-xlsx' || entry.type === 'office-pptx') {
          // A blank document is made by the server (it needs the editor's templates) and opens straight in the editor.
          const workspace = useWorkspaceStore.getState().currentWorkspaceId;
          if (!workspace) return;
          const made = await createOfficeDocument({ workspace, parent, kind: entry.type.slice('office-'.length) as 'docx' | 'xlsx' | 'pptx' });
          nav.goToItem(made.id);
          return;
        }

        if (entry.type === 'smart') {
          // The gallery asks what to start from; from a drive folder or a chosen place the new folder looks inside it.
          const inDrive = (place !== undefined || createTarget(pathname, snapshot).view === 'drive') && parent !== '';
          useSmartGalleryStore.getState().show(inDrive ? parent : undefined);
          return;
        }
        // A second click while the first folder is still being made (a double click) must not make another one.
        if (entry.type === 'folder') {
          if (folderPending) return;
          folderPending = true;
        }
        const created = await store.createItem({ type: entry.type, name: DEFAULT_NAMES[entry.type], parent, doc: DEFAULT_DOCS[entry.type] }).finally(() => {
          folderPending = false;
        });
        // A new page opens at once with its title taking the typing, and the page itself shows where it is (the crumbs, the bar on a phone), so it is not announced: a toast added nothing and, on a phone, sat over the editor's toolbar.
        if (place && entry.type !== 'page') announce(created, entry, place.where);
        // A folder made in the folder you are looking at stays in the list with its name open for typing (Finder, Drive); going
        // into it first would ask the server for a folder it has not stored yet.
        const here = createTarget(pathname, snapshot);
        if (entry.type === 'folder' && here.view === 'drive' && here.parent === parent) {
          useRenameStore.getState().start(created.id);
          return;
        }
        void (isContainerType(entry.type) ? nav.goToDrive(created.id) : nav.goToItem(created.id));
        // A new page opens with the caret in its title (selected, so typing names it); Enter moves into the body.
        if (entry.type === 'page') {
          markFreshPage(created.id, created.name);
          useRenameStore.getState().start(created.id, 'stage');
        }
      } catch (error) {
        releaseTitleKeys();
        toastError(error instanceof Error ? error.message : 'Could not create the item');
      }
    },
    [],
  );

  /** The view the user is in, which decides the main action (an item's own type counts: a page opened from the drive is the drive). */
  const view = useItemsStore((s) => createTarget(pathname, selectSnapshot(s)).view);
  const runMain = useCallback(() => run(mainActionOf(view)), [run, view]);

  /** The + button's long press: the last thing made with the sheet, in the same place, without the sheet. False when there is none to repeat. */
  const runAgain = useCallback((): boolean => {
    const workspace = useWorkspaceStore.getState().currentWorkspaceId;
    const last = workspace ? useRecentPlacesStore.getState().byWorkspace[workspace]?.lastAdd : undefined;
    if (!last) return false;
    const entry = createMenu().find((candidate) => candidate.id === last.entry.id);
    const snapshot = selectSnapshot(useItemsStore.getState());
    const folder = last.parent === '' ? undefined : snapshot.byId[last.parent];
    if (!entry || entry.disabled || (last.parent !== '' && (!folder || folder.deleted))) return false;
    const where = `in ${folder ? baseName(folder) : 'Drive'}`;
    void run(entry, { place: { key: 'again', kind: 'recent', label: where, detail: '', where, parent: last.parent } });
    return true;
  }, [run]);
  return { run, runMain, runAgain, view };
}
