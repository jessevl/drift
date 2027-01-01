/**
 * @file operations.ts
 * @description The operations behind the item actions: rename, move, copy, copy here, trash with undo, color, tags, star, pin and download. Each works for items this device syncs (through the items store, so it works offline) and for items it only lists (through the record API).
 * Based on planneer@a73f6b2:frontend/src/hooks/usePageOperations.ts
 *
 * Move, copy and trash are one request for all the items given (the server takes several ids; trash takes one id per
 * request, so the engine queues one per root). Color and tags are one update per item: the server has no bulk update.
 * Failures are reported with a toast and resolve false.
 * Used by: the item actions hook, the selection pill, drag-and-drop, the destination picker, the trash view.
 */
import { toastError, toastSuccess, useToastStore } from '@frameer/components';
import { downloadOne, downloadZip } from '@/api/downloadApi';
import { moveClashes, moveItemsWith, restoreItem as restoreItemRecord, updateItem as updateItemRecord } from '@/api/itemsApi';
import { addUndoToast } from './toastUndo';
import { isPageFolder } from '@/items/pageFolders';
import { shownName, splitExtension, typeFromName, withExtension } from '@/items/registry';
import { registerPageUndo } from '@/stores/pagesUndo';
import type { Item } from '@/items/types';
import { useDriveStore } from '@/stores/driveStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { useMoveConflictStore } from '@/stores/moveConflictStore';
import { usePhotosContextStore } from '@/stores/photosContextStore';
import { useTrashedHereStore } from '@/stores/trashedHereStore';
import { NotInSyncSetError, syncEngine } from '@/sync/engine';
import { copyName } from '@/sync/engine/optimisticOperations';

/** Whether this device holds the item in its sync set (so changes go through the engine). */
function isSynced(id: string): boolean {
  return useItemsStore.getState().byId[id] !== undefined;
}

/**
 * Updates an item through the engine when this device holds it, else (or when the engine finds it gone, as with a new empty
 * folder the server has just confirmed) through the record API, and shows the answer in the listings.
 */
async function updateOne(id: string, viaEngine: () => Promise<void>, updates: Partial<Pick<Item, 'name' | 'color' | 'tags' | 'icon'>>): Promise<void> {
  // The engine is asked first even when the items store does not list the item yet: the store trails the device's database by
  // a moment, and an update sent around the engine would show only when the server's event comes back (seconds under load).
  // An item the device does not hold throws NotInSyncSetError, and the record API takes it.
  try {
    await viaEngine();
    return;
  } catch (error) {
    if (!(error instanceof NotInSyncSetError)) throw error;
  }
  useDriveStore.getState().patch(await updateItemRecord(id, updates));
}

function messageOf(error: unknown, fallback: string): string {
  if (typeof error === 'object' && error !== null && 'status' in error && error.status === 409) return 'An item with that name already exists here';
  return error instanceof Error && error.message ? error.message : fallback;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** Why a name cannot be used, or null. Mirrors the server's rules (docs/api/items.md "Name rules"). */
export function nameProblem(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'A name cannot be empty';
  if (new TextEncoder().encode(trimmed).length > 255) return 'That name is too long';
  if (/[/\\]/.test(trimmed) || [...trimmed].some((ch) => ch.charCodeAt(0) < 32)) return 'A name cannot contain / or \\';
  if (trimmed === '.' || trimmed === '..') return 'That name is not allowed';
  return null;
}

/** Renames an item. Native items keep their extension. Resolves true when the name changed or was already the same. */
export async function renameItem(item: Item, newName: string): Promise<boolean> {
  const problem = nameProblem(newName);
  if (problem) {
    toastError(problem);
    return false;
  }
  // A page folder is listed as its index page (Budget.dpages) but is named Budget: the folder takes the base name and its index follows on the server.
  const listedAsPage = item.type === 'folder' && !!item.index;
  const name = listedAsPage ? splitExtension(newName.trim(), 'folder').base : withExtension(newName.trim(), item.type);
  if (name === (listedAsPage ? splitExtension(item.name, 'folder').base : item.name)) return true;
  try {
    await updateOne(item.id, () => useItemsStore.getState().renameItem(item.id, name), { name });
    const oldName = item.name;
    addUndoToast({
      message: `Renamed to “${name}”`,
      undo: () => void updateOne(item.id, () => useItemsStore.getState().renameItem(item.id, oldName), { name: oldName }).catch(() => toastError('Could not undo the rename')),
    });
    return true;
  } catch (error) {
    toastError(messageOf(error, 'Could not rename the item'));
    return false;
  }
}

let clipboardToast = '';

/** The toast that says what Copy or Cut put on the clipboard; a paste takes it away and speaks for itself. */
export function rememberClipboardToast(id: string): void {
  clipboardToast = id;
}

function dismissClipboardToast(): void {
  if (clipboardToast) useToastStore.getState().removeToast(clipboardToast);
  clipboardToast = '';
}

/** Where a move or copy puts items: '' is the workspace root (the engine names it `root`). */
const targetOf = (folderId: string): string => (folderId === '' ? 'root' : folderId);

/** Whether every moved item is a page or a page folder. */
const isPageMove = (items: readonly Item[]): boolean => items.every((item) => typeFromName(item.name) === 'page' || isPageFolder(item));

/**
 * The Undo step for a move of pages (the Pages tree's drag and the item menu): the step also goes on the Pages undo stack,
 * so Cmd/Ctrl+Z in Pages takes it back after its toast is gone; it runs once, whoever runs it. Other items keep `undo` as is.
 */
function pageMoveUndo(items: readonly Item[], undo: () => void): () => void {
  return isPageMove(items) ? registerPageUndo(undo) : undo;
}

/**
 * Asks what to do with the moved items whose names the target already holds. Resolves the ids to keep both of and to
 * replace, and null when the person cancelled; skipped items are in neither. Online only: a device that cannot ask the
 * server moves at once and the server suffixes on replay.
 */
async function settleClashes(items: readonly Item[], folderId: string): Promise<{ keep: Item[]; replace: Item[]; skip: Item[] } | null> {
  const moving = items.filter((item) => item.parent !== folderId);
  let clashing: Item[] = [];
  if (moving.length > 0 && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const ids = new Set(await moveClashes(moving.map((item) => item.id), targetOf(folderId)));
      clashing = moving.filter((item) => ids.has(item.id));
    } catch {
      clashing = []; // cannot ask: the move goes the usual way
    }
  }
  if (clashing.length === 0) return { keep: [], replace: [], skip: [] };
  const choices = await useMoveConflictStore.getState().ask(clashing.map((item) => item.name));
  if (!choices) return null;
  const pick = (choice: string) => clashing.filter((_, i) => choices[i] === choice);
  return { keep: pick('suffix'), replace: pick('replace'), skip: pick('skip') };
}

/** Moves items into a folder in one request, asking first what to do with names the folder already has. */
export async function moveItemsTo(items: readonly Item[], folderId: string): Promise<boolean> {
  if (items.length === 0) return true;
  dismissClipboardToast();
  const settled = await settleClashes(items, folderId);
  if (!settled) return false;
  if (settled.skip.length > 0 && settled.skip.length === items.length) {
    toastSuccess(`Skipped ${plural(settled.skip.length, 'item', 'items')}`);
    return true;
  }
  const skipped = new Set(settled.skip.map((item) => item.id));
  const moving = items.filter((item) => !skipped.has(item.id));
  if (settled.keep.length > 0 || settled.replace.length > 0) return moveSettled(moving, settled.replace, folderId, skipped.size);
  try {
    await useItemsStore.getState().moveItems(moving.map((item) => item.id), targetOf(folderId));
    // Unsynced rows are not in the items store, so they leave the listing they were in by hand.
    for (const item of moving) if (!isSynced(item.id) || item.parent !== folderId) useDriveStore.getState().forget(item.id);
    // Taking it back puts each item into the folder it came from, one request per origin.
    const origins = new Map<string, string[]>();
    for (const item of moving) origins.set(item.parent, [...(origins.get(item.parent) ?? []), item.id]);
    let toastId = '';
    const undo = pageMoveUndo(moving, () => {
      // Run from the Pages undo key, the step takes its toast along.
      useToastStore.getState().removeToast(toastId);
      void (async () => {
        try {
          for (const [parent, ids] of origins) await useItemsStore.getState().moveItems(ids, targetOf(parent));
          for (const item of moving) useDriveStore.getState().forget(item.id);
        } catch (error) {
          toastError(messageOf(error, 'Could not undo the move'));
        }
      })();
    });
    toastId = addUndoToast({ message: `Moved ${plural(moving.length, 'item', 'items')}${skipped.size > 0 ? `, skipped ${skipped.size}` : ''}`, undo });
    return true;
  } catch (error) {
    toastError(messageOf(error, 'Could not move the items'));
    return false;
  }
}

/**
 * A move that settled name clashes goes straight to the server, which answers with the names the items got and the items
 * it trashed to make room. Undo puts every item back into its folder under its own name and restores what was replaced.
 */
async function moveSettled(items: readonly Item[], replace: readonly Item[], folderId: string, skipped: number): Promise<boolean> {
  const replaceIds = new Set(replace.map((item) => item.id));
  const target = targetOf(folderId);
  try {
    const replacing = items.filter((item) => replaceIds.has(item.id));
    const rest = items.filter((item) => !replaceIds.has(item.id));
    const merged: Item[] = [];
    const replaced: string[] = [];
    if (replacing.length > 0) {
      const outcome = await moveItemsWith(replacing.map((item) => item.id), target, { conflict: 'replace' });
      merged.push(...outcome.items);
      replaced.push(...outcome.replaced);
    }
    if (rest.length > 0) merged.push(...(await moveItemsWith(rest.map((item) => item.id), target, { conflict: 'suffix' })).items);
    await syncEngine.mergeServerItems(merged, replaced);
    const origins = new Map<string, Item[]>();
    for (const item of items) origins.set(item.parent, [...(origins.get(item.parent) ?? []), item]);
    for (const item of items) useDriveStore.getState().forget(item.id);
    for (const id of replaced) useDriveStore.getState().forget(id);
    useDriveStore.getState().invalidate(folderId);
    const renamed = merged.filter((row) => items.some((item) => item.id === row.id && item.name !== row.name));
    const note = `${renamed.length > 0 ? ` as “${renamed[0]?.name ?? ''}”${renamed.length > 1 ? ` and ${renamed.length - 1} more` : ''}` : ''}${replaced.length > 0 ? `, replaced ${replaced.length}` : ''}${skipped > 0 ? `, skipped ${skipped}` : ''}`;
    addUndoToast({
      message: `Moved ${plural(items.length, 'item', 'items')}${note}`,
      undo: () => {
        void (async () => {
          try {
            for (const [parent, rows] of origins) {
              const names = Object.fromEntries(rows.map((row) => [row.id, row.name]));
              const back = await moveItemsWith(rows.map((row) => row.id), targetOf(parent), { conflict: 'suffix', names });
              await syncEngine.mergeServerItems(back.items);
              useDriveStore.getState().invalidate(parent);
            }
            for (const id of replaced) await syncEngine.mergeServerItems([await restoreItemRecord(id)]);
            useDriveStore.getState().invalidate(folderId);
          } catch (error) {
            toastError(messageOf(error, 'Could not undo the move'));
          }
        })();
      },
    });
    return true;
  } catch (error) {
    toastError(messageOf(error, 'Could not move the items'));
    return false;
  }
}

/**
 * Drops pages onto a plain page: the page becomes a page folder and the pages go into it, queued as one ordered unit.
 * Pages already inside it (when it was promoted meanwhile) are left alone by the move.
 */
export async function movePagesOnto(items: readonly Item[], pageId: string): Promise<boolean> {
  if (items.length === 0) return true;
  const from = items.map((item) => ({ id: item.id, parent: item.parent }));
  const undo = isPageMove(items)
    ? registerPageUndo(() => {
        const byParent = new Map<string, string[]>();
        for (const { id, parent } of from) byParent.set(parent, [...(byParent.get(parent) ?? []), id]);
        for (const [parent, ids] of byParent) void useItemsStore.getState().moveItems(ids, targetOf(parent)).catch((error: unknown) => toastError(messageOf(error, 'Could not undo the move')));
      })
    : undefined;
  try {
    await useItemsStore.getState().movePagesOnto(items.map((item) => item.id), pageId);
    for (const item of items) useDriveStore.getState().forget(item.id);
    // The wording of a reorder in the tree (reorderPages): the page's name, then where it went.
    const byId = useItemsStore.getState().byId;
    const into = byId[pageId];
    const intoName = into ? ` into “${shownName(into.name, into.type)}”` : '';
    const first = items[0];
    toastSuccess(items.length === 1 && first ? `Moved “${shownName(first.name, first.type)}”${intoName}` : `Moved ${items.length} pages${intoName}`, undo);
    return true;
  } catch (error) {
    toastError(messageOf(error, 'Could not move the pages'));
    return false;
  }
}

/**
 * Copies items into a folder in one request. The copies appear when the server has made them. Undo (and ⌘Z) takes the
 * copy back: before it was sent it is dropped, after that the copies go to the trash.
 */
export async function copyItemsTo(items: readonly Item[], folderId: string): Promise<boolean> {
  if (items.length === 0) return true;
  try {
    // The names the open listings show in the target folder, so the copies are named around them from the first frame.
    const listedNames = Object.values(useDriveStore.getState().listings).flatMap((listing) => listing.rows.filter((row) => row.parent === folderId).map((row) => row.name));
    const copy = await useItemsStore.getState().copyItems(items.map((item) => item.id), targetOf(folderId), items, listedNames);
    // One toast: the paste replaces the "Copied" of the clipboard. A copy that a folder makes may still be running on the server, so it says Copying.
    dismissClipboardToast();
    const undo = () => {
      void (async () => {
        try {
          const gone = await useItemsStore.getState().undoCopy(copy);
          useDriveStore.getState().forget(...gone);
          refreshWhenSynced(gone.filter((id) => !copy.tempIds.includes(id)), folderId);
        } catch (error) {
          toastError(messageOf(error, 'Could not undo the copy'));
        }
      })();
    };
    addUndoToast({ message: copyMessage(items, listedNames), undo });
    return true;
  } catch (error) {
    toastError(messageOf(error, 'Could not copy the items'));
    return false;
  }
}

/**
 * Refreshes a folder's listings once the server has taken the trash of every one of `ids`. A listing fetched before that (the
 * server's own copy announces the folder) would otherwise bring a copy Undo has just removed back until the next refresh.
 */
function refreshWhenSynced(ids: readonly string[], folderId: string): void {
  const waiting = new Set(ids);
  if (waiting.size === 0) return;
  const stop = syncEngine.subscribe((event) => {
    const id = event.type === 'op-synced' ? (event.data as { recordId?: string } | undefined)?.recordId : undefined;
    if (!id || !waiting.delete(id) || waiting.size > 0) return;
    stop();
    useDriveStore.getState().invalidate(folderId);
  });
}

/** The copy's toast: the new name of a single copy, or a count. A copy that a folder makes may still be running on the server, so it says Copying. */
function copyMessage(items: readonly Item[], listedNames: readonly string[]): string {
  if (items.some((item) => item.type === 'folder')) return `Copying ${plural(items.length, 'item', 'items')}`;
  const taken = new Set(listedNames.map((name) => name.toLowerCase()));
  const named = items.map((item) => ({ from: item.name, to: copyName(item.name, item.type, taken) }));
  const [only] = named;
  if (only && named.length === 1) return only.from === only.to ? `Copied “${only.from}”` : `Copied “${only.from}” as “${only.to}”`;
  return `Copied ${plural(items.length, 'item', 'items')}${named.some((n) => n.from !== n.to) ? ', renamed where the name was taken' : ''}`;
}

/**
 * Moves items to the trash and offers to undo it. Items inside another selected item go with it, so only the roots are
 * trashed. Lists of photos drop them at once and show them again on Undo, whoever asked (trashedHereStore), and the Photos
 * counts are read again. `onUndoing` runs the moment Undo is pressed (a view that dropped them shows them again before the server answers); `onRestored` runs after the undo reached the server. `words` names them in the toast (Photos says photos).
 */
export async function trashItems(items: readonly Item[], onRestored?: () => void, words: readonly [string, string] = ['item', 'items'], onUndoing?: (restored: readonly Item[]) => void): Promise<boolean> {
  const ids = new Set(items.map((item) => item.id));
  const roots = items.filter((item) => !item.path.split('/').some((segment) => segment !== '' && ids.has(segment)));
  if (roots.length === 0) return true;
  // The rows leave the open listings at once (one update for all of them); the local write and the queue follow. A failure
  // brings the rows back through the listings' own refresh.
  const synced$ = useItemsStore.getState();
  const held = roots.filter((item) => synced$.byId[item.id]);
  for (const item of held) synced$.applyChange({ action: 'delete', recordId: item.id });
  useDriveStore.getState().forget(...roots.map((item) => item.id));
  const rootIds = roots.map((item) => item.id);
  const photos = roots.some((item) => /^(image|video)\//.test(item.mime));
  useTrashedHereStore.getState().trashed(rootIds);
  try {
    for (const item of roots) await useItemsStore.getState().trashItem(item.id);
  } catch (error) {
    useTrashedHereStore.getState().returned(rootIds);
    for (const item of held) useItemsStore.getState().applyChange({ action: 'update', recordId: item.id, record: item });
    for (const parent of new Set(roots.map((item) => item.parent))) useDriveStore.getState().invalidate(parent);
    toastError(messageOf(error, 'Could not delete the items'));
    return false;
  }
  if (photos) usePhotosContextStore.getState().countsChanged();
  const restore = () => {
    useTrashedHereStore.getState().returned(rootIds);
    onUndoing?.(roots);
    void (async () => {
      try {
        for (const item of roots) await useItemsStore.getState().restoreItem(item.id);
        // A timeline that was loaded in between has no row to show again: it reads its window anew once the server knows.
        if (photos) usePhotosContextStore.getState().changed();
        onRestored?.();
      } catch (error) {
        toastError(messageOf(error, 'Could not restore the items'));
      }
    })();
  };
  const what = roots.length === 1 && roots[0] ? `“${roots[0].name}”` : plural(roots.length, words[0], words[1]);
  addUndoToast({ message: `Moved ${what} to the trash`, undo: restore });
  return true;
}

/** Restores trash roots to where they were. */
export async function restoreItems(items: readonly Item[]): Promise<boolean> {
  try {
    for (const item of items) await useItemsStore.getState().restoreItem(item.id, item);
    useTrashedHereStore.getState().returned(items.map((item) => item.id));
    toastSuccess(`Restored ${plural(items.length, 'item', 'items')}`);
    return true;
  } catch (error) {
    toastError(messageOf(error, 'Could not restore the items'));
    return false;
  }
}

/** Sets an update on each item: through the engine for synced items, otherwise through the record API. */
async function updateEach(items: readonly Item[], updates: (item: Item) => Partial<Pick<Item, 'color' | 'tags' | 'icon'>>, failure: string): Promise<boolean> {
  try {
    for (const item of items) {
      const patch = updates(item);
      await updateOne(item.id, () => useItemsStore.getState().updateItem(item.id, patch), patch);
    }
    return true;
  } catch (error) {
    toastError(messageOf(error, failure));
    return false;
  }
}

/** Sets the color of the items ('' clears it). */
export function setColor(items: readonly Item[], color: string): Promise<boolean> {
  return updateEach(items, () => ({ color }), 'Could not change the color');
}

/** Sets the icon of the items ('' for the type's own). */
export function setIcon(items: readonly Item[], icon: string): Promise<boolean> {
  return updateEach(items, () => ({ icon }), 'Could not change the icon');
}

/** Adds a tag to every item that lacks it. */
export function addTag(items: readonly Item[], tag: string): Promise<boolean> {
  return updateEach(items, (item) => ({ tags: (item.tags ?? []).includes(tag) ? (item.tags ?? []) : [...(item.tags ?? []), tag] }), 'Could not add the tag');
}

/** Removes a tag from every item that has it. */
export function removeTag(items: readonly Item[], tag: string): Promise<boolean> {
  return updateEach(items, (item) => ({ tags: (item.tags ?? []).filter((t) => t !== tag) }), 'Could not remove the tag');
}

/** "3 photos", "2 videos" or "5 items" for a selection, by what it holds. */
function mediaCount(items: readonly Item[]): string {
  if (items.every((item) => item.mime.startsWith('image/'))) return plural(items.length, 'photo', 'photos');
  if (items.every((item) => item.mime.startsWith('video/'))) return plural(items.length, 'video', 'videos');
  return plural(items.length, 'item', 'items');
}

/**
 * Stars or unstars each item and says so in a toast with Undo, since a menu or a sheet closes and shows nothing of it
 * (`quiet` for the star button on a row, which fills where the finger is). `favorite` is Photos' name for the same flag:
 * the toast says "Added 3 photos to Favorites" instead of "Starred 3 items".
 */
export async function setStarred(items: readonly Item[], value: boolean, quiet = false, favorite = false): Promise<boolean> {
  const results = await Promise.all(items.map((item) => useItemStateStore.getState().setFlag(item.id, 'starred', value)));
  if (results.includes(false)) toastError(favorite ? 'Could not update the favorites' : 'Could not update the star');
  const ok = !results.includes(false);
  if (ok && !quiet && items.length > 0) {
    const [only] = items;
    const named = only && items.length === 1 ? `“${only.name}”` : null;
    const message = favorite
      ? `${value ? 'Added' : 'Removed'} ${named ?? mediaCount(items)} ${value ? 'to' : 'from'} Favorites`
      : `${value ? 'Starred' : 'Unstarred'} ${named ?? plural(items.length, 'item', 'items')}`;
    addUndoToast({ message, undo: () => void setStarred(items, !value, true, favorite) });
  }
  return ok;
}

/**
 * Downloads the items. One item that is not a folder goes straight to the browser's download (a file's bytes, a native
 * item's package; a page folder is one `.dpages` package); anything else is one streamed zip, so the browser's download UI shows its progress.
 */
export function downloadItems(items: readonly Item[]): boolean {
  if (items.length === 0) return false;
  try {
    const [only] = items;
    if (items.length === 1 && only && (only.type !== 'folder' || isPageFolder(only))) downloadOne(only.id);
    else {
      downloadZip(items.map((item) => item.id));
      // The browser's own download list may be hidden: say that it started.
      toastSuccess(`Downloading ${plural(items.length, 'item', 'items')} as a zip`);
    }
  } catch (error) {
    toastError(messageOf(error, 'Could not download the items'));
    return false;
  }
  return true;
}
