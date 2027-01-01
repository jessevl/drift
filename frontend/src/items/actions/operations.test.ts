/**
 * @file operations.test.ts
 * @description Tests the operations behind the item actions: name rules, rename for synced and listed-only items, one request for a move or copy, trashing roots with an Undo toast that restores, color and tags, star, and download.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '@frameer/components';
import * as downloadApi from '@/api/downloadApi';
import * as itemsApi from '@/api/itemsApi';
import { makeItem } from '@/test-utils/items';
import { useDriveStore } from '@/stores/driveStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { useMoveConflictStore } from '@/stores/moveConflictStore';
import { clearPageUndo, undoLastPageAction } from '@/stores/pagesUndo';
import { NotInSyncSetError, syncEngine, type SyncEvent } from '@/sync/engine';
import { usePhotosContextStore } from '@/stores/photosContextStore';
import { useTrashedHereStore } from '@/stores/trashedHereStore';
import { addTag, copyItemsTo, downloadItems, moveItemsTo, nameProblem, rememberClipboardToast, removeTag, renameItem, restoreItems, setColor, setIcon, setStarred, trashItems } from './operations';
import { undoLatest } from './toastUndo';

vi.mock('@/api/itemsApi', () => ({ updateItem: vi.fn(), moveClashes: vi.fn(), moveItemsWith: vi.fn(), restoreItem: vi.fn() }));
vi.mock('@/api/downloadApi', () => ({ downloadOne: vi.fn(), downloadZip: vi.fn() }));

const api = vi.mocked(itemsApi);
const download = vi.mocked(downloadApi);

function spyOnStore() {
  const store = useItemsStore.getState();
  return {
    rename: vi.spyOn(store, 'renameItem').mockResolvedValue(),
    update: vi.spyOn(store, 'updateItem').mockResolvedValue(),
    move: vi.spyOn(store, 'moveItems').mockResolvedValue(),
    copy: vi.spyOn(store, 'copyItems').mockResolvedValue({ opId: 'op1', tempIds: ['tmp1'] }),
    undoCopy: vi.spyOn(store, 'undoCopy').mockResolvedValue(['tmp1']),
    trash: vi.spyOn(store, 'trashItem').mockResolvedValue(),
    restore: vi.spyOn(store, 'restoreItem').mockResolvedValue(),
  };
}

const toasts = () => useToastStore.getState().toasts;

beforeEach(() => {
  vi.restoreAllMocks();
  api.updateItem.mockReset();
  api.moveClashes.mockReset().mockResolvedValue([]);
  api.moveItemsWith.mockReset();
  api.restoreItem.mockReset();
  download.downloadOne.mockReset();
  download.downloadZip.mockReset();
  useItemsStore.getState().reset();
  useDriveStore.getState().reset();
  useItemStateStore.getState().reset();
  useTrashedHereStore.setState({ ids: {} });
  useToastStore.getState().clearAll();
});

describe('nameProblem', () => {
  it.each([
    ['', 'empty'],
    ['   ', 'empty'],
    ['a/b', '/'],
    ['a\\b', '/'],
    ['bell\u0007', '/'],
    ['.', 'allowed'],
    ['..', 'allowed'],
    ['x'.repeat(256), 'long'],
  ])('refuses %j', (name, reason) => {
    expect(nameProblem(name)).toContain(reason);
  });

  it('accepts ordinary names, accents and emoji', () => {
    expect(nameProblem('Budget 2026')).toBeNull();
    expect(nameProblem('Café ☕')).toBeNull();
    expect(nameProblem('  padded  ')).toBeNull();
    expect(nameProblem('x'.repeat(255))).toBeNull();
  });
});

describe('renameItem', () => {
  it('renames a synced item through the store and keeps the native extension', async () => {
    const spies = spyOnStore();
    const page = makeItem({ id: 'p', type: 'page', name: 'Old.dpage' });
    useItemsStore.getState().applyBulkLoad([page]);
    expect(await renameItem(page, '  New name  ')).toBe(true);
    expect(spies.rename).toHaveBeenCalledWith('p', 'New name.dpage');
  });

  it('renames an item the device only lists through the record API and updates its rows', async () => {
    const spies = spyOnStore();
    spies.rename.mockRejectedValueOnce(new NotInSyncSetError('f')); // the engine does not hold it
    const file = makeItem({ id: 'f', type: 'file', name: 'a.pdf' });
    api.updateItem.mockResolvedValue({ ...file, name: 'b.pdf' });
    const patch = vi.spyOn(useDriveStore.getState(), 'patch');
    expect(await renameItem(file, 'b.pdf')).toBe(true);
    expect(api.updateItem).toHaveBeenCalledWith('f', { name: 'b.pdf' });
    expect(patch).toHaveBeenCalledWith(expect.objectContaining({ id: 'f', name: 'b.pdf' }));
  });

  it('falls back to the record API when the engine no longer holds the item (a new empty folder the server just confirmed)', async () => {
    const spies = spyOnStore();
    const folder = makeItem({ id: 'n', type: 'folder', name: 'New folder' });
    useItemsStore.getState().applyBulkLoad([folder]);
    spies.rename.mockRejectedValueOnce(new NotInSyncSetError('n'));
    api.updateItem.mockResolvedValue({ ...folder, name: 'Gamma' });
    expect(await renameItem(folder, 'Gamma')).toBe(true);
    expect(api.updateItem).toHaveBeenCalledWith('n', { name: 'Gamma' });
  });

  it('does nothing when the name did not change', async () => {
    const spies = spyOnStore();
    const page = makeItem({ id: 'p', type: 'page', name: 'Same.dpage' });
    useItemsStore.getState().applyBulkLoad([page]);
    expect(await renameItem(page, 'Same')).toBe(true);
    expect(spies.rename).not.toHaveBeenCalled();
  });

  it('refuses a bad name with a toast', async () => {
    const page = makeItem({ id: 'p', type: 'page', name: 'Old.dpage' });
    expect(await renameItem(page, 'a/b')).toBe(false);
    expect(toasts().at(-1)).toMatchObject({ type: 'error' });
  });

  it('says so when the name is taken (409)', async () => {
    const spies = spyOnStore();
    spies.rename.mockRejectedValueOnce(new NotInSyncSetError('f'));
    const file = makeItem({ id: 'f', type: 'file', name: 'a.pdf' });
    api.updateItem.mockRejectedValue({ status: 409 });
    expect(await renameItem(file, 'b.pdf')).toBe(false);
    expect(toasts().at(-1)?.message).toMatch(/already exists/);
  });
});

describe('move and copy', () => {
  it('moves all the items in one request, naming the root `root`', async () => {
    const spies = spyOnStore();
    const a = makeItem({ id: 'a', type: 'file', parent: 'x' });
    const b = makeItem({ id: 'b', type: 'page', parent: 'x' });
    useItemsStore.getState().applyBulkLoad([b]);
    expect(await moveItemsTo([a, b], '')).toBe(true);
    expect(spies.move).toHaveBeenCalledTimes(1);
    expect(spies.move).toHaveBeenCalledWith(['a', 'b'], 'root');
  });

  it('lets a move of pages be undone, by the shortcut as well as the toast', async () => {
    const spies = spyOnStore();
    clearPageUndo();
    const page = makeItem({ id: 'p', type: 'page', name: 'Plan.dpage', parent: 'x' });
    await moveItemsTo([page], 'dest');
    expect(spies.move).toHaveBeenLastCalledWith(['p'], 'dest');
    expect(undoLastPageAction()).toBe(true);
    expect(spies.move).toHaveBeenLastCalledWith(['p'], 'x');
    expect(undoLastPageAction()).toBe(false);
    // Files keep Drive's own behaviour: no step.
    await moveItemsTo([makeItem({ id: 'f', type: 'file', name: 'a.pdf', parent: 'x' })], 'dest');
    expect(undoLastPageAction()).toBe(false);
  });

  it('takes a moved row out of the listings it was in', async () => {
    spyOnStore();
    const forget = vi.spyOn(useDriveStore.getState(), 'forget');
    const file = makeItem({ id: 'f', type: 'file', parent: 'x' });
    await moveItemsTo([file], 'dest');
    expect(forget).toHaveBeenCalledWith('f');
  });

  it('copies all the items in one request', async () => {
    const spies = spyOnStore();
    await copyItemsTo([makeItem({ id: 'a' }), makeItem({ id: 'b' })], 'dest');
    expect(spies.copy).toHaveBeenCalledTimes(1);
    expect(spies.copy).toHaveBeenCalledWith(['a', 'b'], 'dest', [expect.objectContaining({ id: 'a' }), expect.objectContaining({ id: 'b' })], expect.any(Array));
  });

  it('offers Undo for a copy, and ⌘Z takes it back the same way', async () => {
    const spies = spyOnStore();
    const forget = vi.spyOn(useDriveStore.getState(), 'forget');
    await copyItemsTo([makeItem({ id: 'a', name: 'A.pdf', type: 'file' })], 'dest');
    const toast = toasts().at(-1);
    expect(toast).toMatchObject({ type: 'success', message: 'Copied “A.pdf”' });
    expect(undoLatest()).toBe(true);
    await vi.waitFor(() => expect(forget).toHaveBeenCalledWith('tmp1'));
    expect(spies.undoCopy).toHaveBeenCalledWith({ opId: 'op1', tempIds: ['tmp1'] });
    expect(toasts().some((t) => t.id === toast?.id)).toBe(false);
  });

  it('refreshes the target once the server has trashed the copies an Undo removed', async () => {
    const spies = spyOnStore();
    spies.undoCopy.mockResolvedValue(['tmp1', 'srv1']);
    let listener: ((event: SyncEvent) => void) | undefined;
    vi.spyOn(syncEngine, 'subscribe').mockImplementation((fn) => {
      listener = fn;
      return () => (listener = undefined);
    });
    const invalidate = vi.spyOn(useDriveStore.getState(), 'invalidate');
    await copyItemsTo([makeItem({ id: 'a', name: 'A.pdf', type: 'file' })], 'dest');
    undoLatest();
    await vi.waitFor(() => expect(listener).toBeDefined());
    expect(invalidate).not.toHaveBeenCalled();
    listener?.({ type: 'op-synced', data: { recordId: 'srv1' } });
    expect(invalidate).toHaveBeenCalledWith('dest');
    expect(listener).toBeUndefined();
  });

  it('reports a failed undo of a copy', async () => {
    const spies = spyOnStore();
    spies.undoCopy.mockRejectedValue(new Error('Offline'));
    await copyItemsTo([makeItem({ id: 'a', name: 'A.pdf', type: 'file' })], 'dest');
    toasts().at(-1)?.onUndo?.();
    await vi.waitFor(() => expect(toasts().at(-1)).toMatchObject({ type: 'error', message: 'Offline' }));
  });

  it('reports a failed move and resolves false', async () => {
    vi.spyOn(useItemsStore.getState(), 'moveItems').mockRejectedValue(new Error('No room'));
    expect(await moveItemsTo([makeItem({ id: 'a' })], 'dest')).toBe(false);
    expect(toasts().at(-1)).toMatchObject({ type: 'error', message: 'No room' });
  });

  it('does nothing for no items', async () => {
    const spies = spyOnStore();
    expect(await moveItemsTo([], 'dest')).toBe(true);
    expect(spies.move).not.toHaveBeenCalled();
  });
});

describe('moving onto a name that is taken', () => {
  const mover = makeItem({ id: 'm', type: 'folder', name: 'Renders', parent: 'from' });
  const answer = (choices: ('suffix' | 'replace' | 'skip')[]) => vi.spyOn(useMoveConflictStore.getState(), 'ask').mockResolvedValue(choices);

  it('asks before moving and moves nothing when the question is closed', async () => {
    const spies = spyOnStore();
    api.moveClashes.mockResolvedValue(['m']);
    const ask = vi.spyOn(useMoveConflictStore.getState(), 'ask').mockResolvedValue(null);
    expect(await moveItemsTo([mover], 'dest')).toBe(false);
    expect(ask).toHaveBeenCalledWith(['Renders']);
    expect(spies.move).not.toHaveBeenCalled();
    expect(api.moveItemsWith).not.toHaveBeenCalled();
  });

  it('skips the item, so nothing moves', async () => {
    const spies = spyOnStore();
    api.moveClashes.mockResolvedValue(['m']);
    answer(['skip']);
    expect(await moveItemsTo([mover], 'dest')).toBe(true);
    expect(spies.move).not.toHaveBeenCalled();
    expect(toasts().at(-1)?.message).toBe('Skipped 1 item');
  });

  it('keeps both and Undo puts the item back under its own name', async () => {
    spyOnStore();
    const merge = vi.spyOn(syncEngine, 'mergeServerItems').mockResolvedValue();
    api.moveClashes.mockResolvedValue(['m']);
    answer(['suffix']);
    api.moveItemsWith.mockResolvedValueOnce({ items: [{ ...mover, name: 'Renders (2)', parent: 'dest' }], replaced: [] });
    expect(await moveItemsTo([mover], 'dest')).toBe(true);
    expect(api.moveItemsWith).toHaveBeenCalledWith(['m'], 'dest', { conflict: 'suffix' });
    const toast = toasts().at(-1);
    expect(toast?.message).toBe('Moved 1 item as “Renders (2)”');
    api.moveItemsWith.mockResolvedValueOnce({ items: [{ ...mover }], replaced: [] });
    toast?.onUndo?.();
    await vi.waitFor(() => expect(api.moveItemsWith).toHaveBeenCalledTimes(2));
    expect(api.moveItemsWith).toHaveBeenLastCalledWith(['m'], 'from', { conflict: 'suffix', names: { m: 'Renders' } });
    expect(merge).toHaveBeenCalled();
  });

  it('replaces, and Undo restores the item that went to the trash', async () => {
    spyOnStore();
    vi.spyOn(syncEngine, 'mergeServerItems').mockResolvedValue();
    api.moveClashes.mockResolvedValue(['m']);
    answer(['replace']);
    api.moveItemsWith.mockResolvedValueOnce({ items: [{ ...mover, parent: 'dest' }], replaced: ['old'] });
    await moveItemsTo([mover], 'dest');
    expect(api.moveItemsWith).toHaveBeenCalledWith(['m'], 'dest', { conflict: 'replace' });
    const toast = toasts().at(-1);
    expect(toast?.message).toBe('Moved 1 item, replaced 1');
    api.moveItemsWith.mockResolvedValueOnce({ items: [{ ...mover }], replaced: [] });
    api.restoreItem.mockResolvedValue(makeItem({ id: 'old', name: 'Renders', parent: 'dest' }));
    toast?.onUndo?.();
    await vi.waitFor(() => expect(api.restoreItem).toHaveBeenCalledWith('old'));
  });

  it('moves without asking when nothing clashes', async () => {
    const spies = spyOnStore();
    const ask = vi.spyOn(useMoveConflictStore.getState(), 'ask');
    await moveItemsTo([mover], 'dest');
    expect(ask).not.toHaveBeenCalled();
    expect(spies.move).toHaveBeenCalledWith(['m'], 'dest');
  });

  it('a paste speaks with one toast, and says when a copy was renamed', async () => {
    spyOnStore();
    useDriveStore.getState().reset();
    const file = makeItem({ id: 'a', type: 'file', name: 'NDA.pdf', parent: 'dest' });
    vi.spyOn(useDriveStore, 'getState').mockReturnValue({ ...useDriveStore.getState(), listings: { k: { rows: [file], cursor: null, status: 'done', generation: 0 } } });
    rememberClipboardToast(useToastStore.getState().addToast({ type: 'success', message: 'Copied “NDA.pdf”' }));
    await copyItemsTo([file], 'dest');
    expect(toasts().map((t) => t.message)).toEqual(['Copied “NDA.pdf” as “NDA (2).pdf”']);
  });
});

describe('trashItems', () => {
  it('trashes each root once: items inside another selected item go with it', async () => {
    const spies = spyOnStore();
    const folder = makeItem({ id: 'f', type: 'folder', path: '/' });
    const inside = makeItem({ id: 'i', type: 'page', parent: 'f', path: '/f/' });
    const other = makeItem({ id: 'o', type: 'page', path: '/' });
    await trashItems([folder, inside, other]);
    expect(spies.trash.mock.calls.map(([id]) => id)).toEqual(['f', 'o']);
  });

  it('offers Undo, which restores what was trashed', async () => {
    const spies = spyOnStore();
    await trashItems([makeItem({ id: 'a', name: 'A.dpage' }), makeItem({ id: 'b', name: 'B.dpage' })]);
    const toast = toasts().at(-1);
    expect(toast).toMatchObject({ type: 'success', message: 'Moved 2 items to the trash' });
    expect(toast?.onUndo).toBeTypeOf('function');
    toast?.onUndo?.();
    await vi.waitFor(() => expect(spies.restore.mock.calls.map(([id]) => id)).toEqual(['a', 'b']));
  });

  it('tells the caller the moment Undo is pressed, before the server has restored anything', async () => {
    const spies = spyOnStore();
    spies.restore.mockImplementation(() => new Promise(() => undefined)); // the server never answers
    const undoing = vi.fn();
    const a = makeItem({ id: 'a', name: 'a.jpg' });
    await trashItems([a], undefined, ['photo', 'photos'], undoing);
    toasts().at(-1)?.onUndo?.();
    expect(undoing).toHaveBeenCalledWith([a]);
  });

  it('names what it moved in the caller\'s words (Photos says photos)', async () => {
    spyOnStore();
    await trashItems([makeItem({ id: 'a', name: 'a.jpg' }), makeItem({ id: 'b', name: 'b.jpg' }), makeItem({ id: 'c', name: 'c.jpg' })], undefined, ['photo', 'photos']);
    expect(toasts().at(-1)).toMatchObject({ message: 'Moved 3 photos to the trash' });
  });

  it('names a single item in the message and keeps the toast long enough to undo', async () => {
    spyOnStore();
    await trashItems([makeItem({ id: 'a', name: 'Budget.dpage' })]);
    expect(toasts().at(-1)).toMatchObject({ message: 'Moved “Budget.dpage” to the trash', duration: 8000 });
  });

  it('takes photos out of the photo lists before anything is written, and puts them back on Undo or a failure', async () => {
    const spies = spyOnStore();
    const gone = () => Object.keys(useTrashedHereStore.getState().ids);
    const photo = makeItem({ id: 'p', type: 'file', name: 'p.jpg', mime: 'image/jpeg' });
    const counts = usePhotosContextStore.getState().countsRevision;
    const trashing = trashItems([photo]);
    expect(gone()).toEqual(['p']);
    await trashing;
    expect(usePhotosContextStore.getState().countsRevision).toBeGreaterThan(counts);
    const revision = usePhotosContextStore.getState().revision;
    toasts().at(-1)?.onUndo?.();
    expect(gone()).toEqual([]);
    await vi.waitFor(() => expect(usePhotosContextStore.getState().revision).toBeGreaterThan(revision)); // a list loaded in between
    spies.trash.mockRejectedValue(new Error('Nope'));
    await trashItems([photo]);
    expect(gone()).toEqual([]);
  });

  it('shows a photo again that is restored from the trash', async () => {
    spyOnStore();
    const photo = makeItem({ id: 'p', type: 'file', name: 'p.jpg', mime: 'image/jpeg' });
    await trashItems([photo]);
    await restoreItems([photo]);
    expect(useTrashedHereStore.getState().ids).toEqual({});
  });

  it('forgets the trashed rows of the listings', async () => {
    spyOnStore();
    const forget = vi.spyOn(useDriveStore.getState(), 'forget');
    await trashItems([makeItem({ id: 'a' })]);
    expect(forget).toHaveBeenCalledWith('a');
  });

  it('reports a failure and offers no undo', async () => {
    vi.spyOn(useItemsStore.getState(), 'trashItem').mockRejectedValue(new Error('Nope'));
    expect(await trashItems([makeItem({ id: 'a' })])).toBe(false);
    expect(toasts().at(-1)).toMatchObject({ type: 'error', message: 'Nope' });
  });
});

describe('restoreItems', () => {
  it('restores each item and says so', async () => {
    const spies = spyOnStore();
    expect(await restoreItems([makeItem({ id: 'a' }), makeItem({ id: 'b' })])).toBe(true);
    expect(spies.restore).toHaveBeenCalledTimes(2);
    expect(toasts().at(-1)?.message).toBe('Restored 2 items');
  });
});

describe('color, icon and tags', () => {
  it('updates held items through the engine and listed-only ones through the API, one update each', async () => {
    const spies = spyOnStore();
    const synced = makeItem({ id: 's', type: 'folder' });
    const listed = makeItem({ id: 'l', type: 'folder' });
    useItemsStore.getState().applyBulkLoad([synced]);
    spies.update.mockImplementation(async (id) => {
      if (id === 'l') throw new NotInSyncSetError(id); // the engine does not hold the listed one
    });
    api.updateItem.mockResolvedValue({ ...listed, color: '#ff0000' });
    expect(await setColor([synced, listed], '#ff0000')).toBe(true);
    expect(spies.update).toHaveBeenCalledWith('s', { color: '#ff0000' });
    expect(api.updateItem).toHaveBeenCalledWith('l', { color: '#ff0000' });
  });

  it('sets the icon', async () => {
    const spies = spyOnStore();
    const item = makeItem({ id: 's' });
    useItemsStore.getState().applyBulkLoad([item]);
    await setIcon([item], 'Rocket');
    expect(spies.update).toHaveBeenCalledWith('s', { icon: 'Rocket' });
  });

  it('adds a tag only where it is missing and removes it where it is', async () => {
    const spies = spyOnStore();
    const a = makeItem({ id: 'a', tags: ['work'] });
    const b = makeItem({ id: 'b', tags: null });
    useItemsStore.getState().applyBulkLoad([a, b]);
    await addTag([a, b], 'work');
    expect(spies.update).toHaveBeenCalledWith('a', { tags: ['work'] });
    expect(spies.update).toHaveBeenCalledWith('b', { tags: ['work'] });
    await removeTag([a], 'work');
    expect(spies.update).toHaveBeenLastCalledWith('a', { tags: [] });
  });
});

describe('star', () => {
  it('sets the flag of every item and report a failure', async () => {
    const setFlag = vi.spyOn(useItemStateStore.getState(), 'setFlag').mockResolvedValue(true);
    await setStarred([makeItem({ id: 'a' }), makeItem({ id: 'b' })], true);
    expect(setFlag.mock.calls).toEqual([['a', 'starred', true], ['b', 'starred', true]]);
    setFlag.mockResolvedValue(false);
    expect(await setStarred([makeItem({ id: 'a' })], true)).toBe(false);
    expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ type: 'error' });
  });

  it('says so in a toast whose Undo puts the star back, unless it is the row button (quiet)', async () => {
    const setFlag = vi.spyOn(useItemStateStore.getState(), 'setFlag').mockResolvedValue(true);
    await setStarred([makeItem({ id: 'a', name: 'Plan.pdf' })], true, true);
    expect(toasts().filter((toast) => toast.type === 'success')).toHaveLength(0);
    await setStarred([makeItem({ id: 'a', name: 'Plan.pdf' })], true);
    const toast = toasts().at(-1);
    expect(toast?.message).toBe('Starred “Plan.pdf”');
    toast?.onUndo?.();
    await vi.waitFor(() => expect(setFlag).toHaveBeenLastCalledWith('a', 'starred', false));
    expect(toasts().filter((t) => t.type === 'success')).toHaveLength(0);
  });

  it('says Favorites in Photos, naming photos, videos or items by the selection', async () => {
    const setFlag = vi.spyOn(useItemStateStore.getState(), 'setFlag').mockResolvedValue(true);
    const photo = (id: string) => makeItem({ id, type: 'file', name: `${id}.jpg`, mime: 'image/jpeg' });
    const video = (id: string) => makeItem({ id, type: 'file', name: `${id}.mp4`, mime: 'video/mp4' });
    await setStarred([photo('a'), photo('b'), photo('c')], true, false, true);
    expect(toasts().at(-1)?.message).toBe('Added 3 photos to Favorites');
    await setStarred([photo('a'), photo('b'), photo('c')], false, false, true);
    expect(toasts().at(-1)?.message).toBe('Removed 3 photos from Favorites');
    await setStarred([video('v'), video('w')], true, false, true);
    expect(toasts().at(-1)?.message).toBe('Added 2 videos to Favorites');
    await setStarred([photo('a'), video('v')], true, false, true);
    expect(toasts().at(-1)?.message).toBe('Added 2 items to Favorites');
    await setStarred([photo('a')], true, false, true);
    expect(toasts().at(-1)?.message).toBe('Added “a.jpg” to Favorites');
    toasts().at(-1)?.onUndo?.();
    await vi.waitFor(() => expect(setFlag).toHaveBeenLastCalledWith('a', 'starred', false));
  });
});

describe('download', () => {
  it('sends one file or package straight to the browser', () => {
    expect(downloadItems([makeItem({ id: 'f', type: 'file' })])).toBe(true);
    expect(download.downloadOne).toHaveBeenCalledWith('f');
    expect(download.downloadZip).not.toHaveBeenCalled();
  });

  it('sends a page folder straight to the browser as its one package', () => {
    downloadItems([makeItem({ id: 'pf', type: 'folder', index: 'idx' })]);
    expect(download.downloadOne).toHaveBeenCalledWith('pf');
    expect(download.downloadZip).not.toHaveBeenCalled();
  });

  it('zips a folder, and zips a selection of several items', () => {
    downloadItems([makeItem({ id: 'd', type: 'folder' })]);
    expect(download.downloadZip).toHaveBeenLastCalledWith(['d']);
    downloadItems([makeItem({ id: 'p', type: 'page' }), makeItem({ id: 'f', type: 'file' })]);
    expect(download.downloadZip).toHaveBeenLastCalledWith(['p', 'f']);
    expect(download.downloadOne).not.toHaveBeenCalled();
  });

  it('does nothing for an empty selection and reports a failure', () => {
    expect(downloadItems([])).toBe(false);
    download.downloadOne.mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(downloadItems([makeItem({ id: 'f', type: 'file' })])).toBe(false);
    expect(toasts().at(-1)).toMatchObject({ type: 'error', message: 'blocked' });
  });
});
