/**
 * @file createActions.test.ts
 * @description Tests where new items go from each view, the create menu and the main action of each view.
 * Used by: Vitest.
 */
import { glassIconOf } from '@/items/icons/glassComponents';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { useSyncStore } from '@/stores/syncStore';
import { treeSnapshot } from '@/test-utils/items';
import { createMenu, createTarget, DEFAULT_DOCS, DEFAULT_NAMES, mainActionDisplay, mainActionOf, resolveSystemFolderId, systemFolder } from './createActions';

const snapshot = treeSnapshot({
  pagesFolder: { fields: { system: 'pages' }, children: { note: {} } },
  tasksFolder: { fields: { system: 'tasks' }, children: { inbox: { type: 'tasks', fields: { system: 'inbox' } } } },
  boardsFolder: { fields: { system: 'whiteboards' } },
  photos: { type: 'folder', children: { sub: { type: 'folder' } } },
});

describe('createTarget', () => {
  it('sends new items from a dedicated view to that type\'s system folder', () => {
    expect(createTarget('/pages', snapshot)).toEqual({ view: 'pages', parent: 'pagesFolder' });
    expect(createTarget('/tasks/today', snapshot)).toEqual({ view: 'tasks', parent: 'tasksFolder' });
    expect(createTarget('/whiteboards', snapshot)).toEqual({ view: 'whiteboards', parent: 'boardsFolder' });
  });

  it('uses the workspace root from Home, which is the drive\'s root', () => {
    expect(createTarget('/', snapshot)).toEqual({ view: 'drive', parent: '' });
  });

  it('uses the folder being shown in the drive, and the root otherwise', () => {
    expect(createTarget('/drive/f/sub', snapshot)).toEqual({ view: 'drive', parent: 'sub' });
    expect(createTarget('/drive', snapshot)).toEqual({ view: 'drive', parent: '' });
    expect(createTarget('/drive/trash', snapshot)).toEqual({ view: 'drive', parent: '' });
    expect(createTarget('/drive/photos', snapshot)).toEqual({ view: 'photos', parent: '' });
  });

  it('puts an opened page in its view and uses the folder it lives in', () => {
    expect(createTarget('/i/note', snapshot)).toEqual({ view: 'pages', parent: 'pagesFolder' });
    expect(createTarget('/i/photos', snapshot)).toEqual({ view: 'drive', parent: 'photos' });
  });

  it('falls back to the root when the system folder is not on the device', () => {
    expect(createTarget('/pages', treeSnapshot({})).parent).toBe('');
  });
});

describe('systemFolder', () => {
  it('finds the live item of a system kind', () => {
    expect(systemFolder(snapshot, 'inbox')?.id).toBe('inbox');
    expect(systemFolder(snapshot, 'journal')).toBeUndefined();
  });
});

describe('createMenu / mainActionOf', () => {
  it('offers every hand-made type, a task, the three blank office documents and the two uploads', () => {
    useSyncStore.setState({ isOnline: true });
    const menu = createMenu();
    expect(menu.map((e) => e.type)).toEqual(['folder', 'page', 'tasks', 'whiteboard', 'base', 'smart', 'task', 'office-docx', 'office-xlsx', 'office-pptx', 'upload', 'upload-folder']);
    expect(menu.find((e) => e.type === 'upload')).toMatchObject({ label: 'Upload files' });
    expect(menu.find((e) => e.type === 'upload-folder')).toMatchObject({ label: 'Upload folder' });
    expect(menu.some((e) => e.disabled)).toBe(false);
    expect(menu.find((e) => e.type === 'file' as never)).toBeUndefined();
  });

  it('picks the main action of each view', () => {
    expect(mainActionOf('pages').label).toBe('Page');
    expect(mainActionOf('tasks').type).toBe('task');
    expect(mainActionOf('whiteboards').type).toBe('whiteboard');
    expect(mainActionOf('bases').type).toBe('base');
    expect(mainActionOf('drive').type).toBe('folder');
  });

  it('shows the default type before the click: its label and registry icon', () => {
    expect(mainActionDisplay('pages')).toEqual({ label: 'New page', icon: glassIconOf('page') });
    expect(mainActionDisplay('drive')).toEqual({ label: 'New folder', icon: glassIconOf('folder') });
    expect(mainActionDisplay('whiteboards')).toEqual({ label: 'New whiteboard', icon: glassIconOf('whiteboard') });
    expect(mainActionDisplay('tasks')).toEqual({ label: 'New task', icon: glassIconOf('task') });
    expect(mainActionDisplay('photos').label).toBe('Upload files');
  });

  it('has a starting name for every type and a document for task lists', () => {
    expect(DEFAULT_NAMES.page).toBe('Untitled');
    expect(DEFAULT_DOCS.tasks).toEqual({ sections: [], viewSettings: {} });
    expect(DEFAULT_DOCS.page).toBeUndefined();
    expect(DEFAULT_DOCS.base).toMatchObject({ version: 1, fieldOrder: [expect.any(String)], viewOrder: [expect.any(String)] });
  });
});

describe('createMenu with the document editor', () => {
  it('offers a blank document, spreadsheet and presentation (the built-in editor edits all three), before the uploads, and disables them offline', () => {
    useSyncStore.setState({ isOnline: true });
    const types = createMenu().map((entry) => entry.type);
    expect(types.filter((type) => type.startsWith('office-'))).toEqual(['office-docx', 'office-xlsx', 'office-pptx']);
    expect(types.indexOf('office-pptx')).toBeLessThan(types.indexOf('upload'));
    expect(createMenu().find((entry) => entry.type === 'office-docx')?.disabled).toBe(false);
    useSyncStore.setState({ isOnline: false });
    expect(createMenu().find((entry) => entry.type === 'office-docx')).toMatchObject({ disabled: true, hint: 'Needs a connection' });
    useSyncStore.setState({ isOnline: true });
  });
});

describe('resolveSystemFolderId', () => {
  afterEach(() => {
    vi.useRealTimers();
    useItemsStore.getState().applyBulkLoad([]);
  });

  it('answers at once when the folder is in the store', async () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'bf', type: 'folder', system: 'bases' })]);
    await expect(resolveSystemFolderId('bases')).resolves.toBe('bf');
  });

  it('waits for a folder that has not synced yet instead of answering the root', async () => {
    useItemsStore.getState().applyBulkLoad([]);
    const pending = resolveSystemFolderId('bases');
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'bf', type: 'folder', system: 'bases' })]);
    await expect(pending).resolves.toBe('bf');
  });

  it('gives up with the root when the folder never comes', async () => {
    vi.useFakeTimers();
    useItemsStore.getState().applyBulkLoad([]);
    const pending = resolveSystemFolderId('bases', 500);
    await vi.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toBe('');
  });
});
