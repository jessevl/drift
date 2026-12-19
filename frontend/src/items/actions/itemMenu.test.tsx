/**
 * @file itemMenu.test.tsx
 * @description Tests the list of actions: one item gets every action, a selection the ones that fit all of it, system folders are locked, types add their own through the registry, and each entry runs its command.
 * Used by: Vitest.
 */
import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import type { MenuEntry } from '../ui/MenuList';
import { buildItemMenu as buildMenu, quickActionsOf, type MenuContext } from './itemMenu';
import type { ItemCommands } from './useItemCommands';

function commands(): { [K in keyof ItemCommands]: ReturnType<typeof vi.fn> } {
  return {
    preview: vi.fn(), open: vi.fn(), openInEditor: vi.fn(), openInNewTab: vi.fn(), rename: vi.fn(), moveTo: vi.fn(), copyTo: vi.fn(), duplicate: vi.fn(), toggleStar: vi.fn(), toggleOffline: vi.fn(),
    tag: vi.fn(), color: vi.fn(), info: vi.fn(), share: vi.fn(), trash: vi.fn(), download: vi.fn(), compress: vi.fn(), extract: vi.fn(), demote: vi.fn(), addSubpage: vi.fn(), addToAlbum: vi.fn(), importAsBase: vi.fn(), manageSections: vi.fn(), clearCompleted: vi.fn(), editRules: vi.fn(), newSmartInside: vi.fn(), stash: vi.fn(), paste: vi.fn(), setColor: vi.fn(), newFolderIn: vi.fn(), copyLink: vi.fn(), versions: vi.fn(), exportMarkdown: vi.fn(),
  };
}

function context(overrides: Partial<MenuContext> = {}, cmd = commands()): MenuContext & { cmd: ReturnType<typeof commands> } {
  return {
    commands: cmd as unknown as ItemCommands,
    anchor: { x: 1, y: 2 },
    isStarred: () => false,
    isOffline: () => false,
    parentOf: () => undefined,
    ...overrides,
    cmd,
  };
}

/** The menu with "More" opened in place, so a test finds any action by id. */
const buildItemMenu = (...args: Parameters<typeof buildMenu>): MenuEntry[] => buildMenu(...args).flatMap((entry) => (entry.submenu ? [...entry.submenu] : [entry]));

const ids = (entries: ReturnType<typeof buildItemMenu>) => entries.map((entry) => entry.id);

describe('send a copy', () => {
  const pdf = makeItem({ id: 'pdf', type: 'file', name: 'policy.pdf', size: 1000 });

  it('is offered for one file where the browser shares files, never for a folder or a selection', () => {
    expect(ids(buildItemMenu([pdf], context()))).not.toContain('send-copy');
    Object.defineProperty(navigator, 'share', { value: vi.fn(), configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    try {
      expect(ids(buildItemMenu([pdf], context()))).toContain('send-copy');
      expect(ids(buildItemMenu([makeItem({ id: 'fo', type: 'folder' })], context()))).not.toContain('send-copy');
      expect(ids(buildItemMenu([pdf, makeItem({ id: 'b', type: 'file', size: 5 })], context()))).not.toContain('send-copy');
    } finally {
      Reflect.deleteProperty(navigator, 'share');
      Reflect.deleteProperty(navigator, 'canShare');
    }
  });
});

describe('open in editor', () => {
  const doc = makeItem({ id: 'd', type: 'file', name: 'plan.docx' });
  const office = (online: boolean, opens = true) => ({ opens: () => opens, online });

  it('is absent when the document editor is off or does not open the file', () => {
    expect(ids(buildItemMenu([doc], context()))).not.toContain('open-in-editor');
    expect(ids(buildItemMenu([doc], context({ office: office(true, false) })))).not.toContain('open-in-editor');
  });

  it('sits right after Open as "Edit" and runs its command', () => {
    const ctx = context({ office: office(true) });
    const entries = buildItemMenu([doc], ctx);
    expect(ids(entries).filter((id) => !['preview', 'share', 'star', 'download'].includes(id)).slice(0, 2)).toEqual(['open', 'open-in-editor']);
    entries.find((e) => e.id === 'open-in-editor')?.onSelect();
    expect(ctx.cmd.openInEditor).toHaveBeenCalledWith(doc);
    expect(entries.find((e) => e.id === 'open-in-editor')?.label).toBe('Edit');
  });

  it('is disabled offline, and not offered for a selection', () => {
    const offline = buildItemMenu([doc], context({ office: office(false) })).find((e) => e.id === 'open-in-editor');
    expect(offline?.disabled).toBe(true);
    expect(ids(buildItemMenu([doc, makeItem({ id: 'e', type: 'file', name: 'b.docx' })], context({ office: office(true) })))).not.toContain('open-in-editor');
  });
});

describe('add to album', () => {
  const photo = makeItem({ id: 'p', type: 'file', name: 'a.jpg', mime: 'image/jpeg' });
  const clip = makeItem({ id: 'c', type: 'file', name: 'a.mp4', mime: 'video/mp4' });

  it('is offered for a photo or video, through the type, and runs the command', () => {
    for (const item of [photo, clip]) {
      const ctx = context();
      const entry = buildItemMenu([item], ctx).find((e) => e.id === 'add-to-album');
      expect(entry?.label).toBe('Album');
      expect(entry?.quick).toBe(true);
      entry?.onSelect();
      expect(ctx.cmd.addToAlbum).toHaveBeenCalledWith([item]);
    }
  });

  it('is offered for a selection only when all of it is photos or videos', () => {
    const ctx = context();
    buildItemMenu([photo, clip], ctx).find((e) => e.id === 'add-to-album')?.onSelect();
    expect(ctx.cmd.addToAlbum).toHaveBeenCalledWith([photo, clip]);
    expect(ids(buildItemMenu([photo, makeItem({ id: 'd', type: 'file', mime: 'application/pdf' })], context()))).not.toContain('add-to-album');
  });

  it('is not offered for documents, pages or folders', () => {
    for (const item of [makeItem({ id: 'd', type: 'file', mime: 'application/pdf' }), makeItem({ id: 'g', type: 'page' }), makeItem({ id: 'f', type: 'folder' })]) {
      expect(ids(buildItemMenu([item], context()))).not.toContain('add-to-album');
    }
  });
});

describe('turn into a base', () => {
  it('is offered for spreadsheets and CSV files, through the type, and runs the command', () => {
    for (const name of ['budget.xlsx', 'old.xls', 'sheet.ods', 'rows.csv', 'rows.TSV']) {
      const item = makeItem({ id: 'x', type: 'file', name });
      const ctx = context();
      const entry = buildItemMenu([item], ctx).find((e) => e.id === 'import-as-base');
      expect(entry?.label).toBe('Turn into a base…');
      entry?.onSelect();
      expect(ctx.cmd.importAsBase).toHaveBeenCalledWith(item);
    }
  });

  it('is not offered for other files or for folders', () => {
    for (const item of [makeItem({ id: 'd', type: 'file', name: 'a.pdf' }), makeItem({ id: 'f', type: 'folder', name: 'data.csv' })]) {
      expect(ids(buildItemMenu([item], context()))).not.toContain('import-as-base');
    }
  });
});

describe('the top level of the menu', () => {
  it('has at most eleven rows (thirteen for a page), with the long tail behind More', () => {
    const kinds = [
      makeItem({ id: 'f', type: 'folder' }),
      makeItem({ id: 'p', type: 'page' }),
      makeItem({ id: 'd', type: 'file', name: 'a.pdf' }),
      makeItem({ id: 't', type: 'tasks' }),
    ];
    for (const item of kinds) {
      const top = buildMenu([item], context({ office: { opens: (it) => it.type === 'file', online: true } })).filter((entry) => !entry.quick);
      // A page also lists Add subpage and Export as Markdown at the top, where its author looks for them.
      expect(top.length).toBeLessThanOrEqual(item.type === 'page' ? 13 : 11);
      const more = top.find((entry) => entry.id === 'more');
      expect(more?.submenu?.map((entry) => entry.id)).toEqual(expect.arrayContaining(['copy-to', 'compress']));
    }
  });

  it('shows the shortcut of every action that has one', () => {
    const entries = buildItemMenu([makeItem({ id: 'a', type: 'file', name: 'a.pdf' })], context());
    const hint = (id: string) => entries.find((entry) => entry.id === id)?.hint;
    expect(hint('open')).toBe('↵');
    expect(hint('rename')).toBe('F2');
    expect(hint('delete')).toBe('Del');
    expect(hint('copy')).toMatch(/C$/);
    expect(hint('cut')).toMatch(/X$/);
  });
});

describe('buildItemMenu', () => {
  it('lists every action for one item, in order', () => {
    const entries = buildItemMenu([makeItem({ id: 'a', type: 'file', name: 'a.pdf' })], context());
    expect(ids(entries)).toEqual(['preview', 'share', 'star', 'download', 'open', 'rename', 'move-to', 'duplicate', 'tag', 'copy-link', 'versions', 'open-new-tab', 'copy', 'cut', 'copy-to', 'offline', 'compress', 'info', 'delete']);
  });

  it('adds Download for native items', () => {
    const entries = buildItemMenu([makeItem({ id: 'a', type: 'page' })], context());
    expect(ids(entries)).toContain('download');
    expect(ids(entries).indexOf('download')).toBeLessThan(ids(entries).indexOf('delete'));
    expect(entries.find((entry) => entry.id === 'download')?.quick).toBe(true);
  });

  it('offers a selection only the actions that fit all of it', () => {
    const entries = buildItemMenu([makeItem({ id: 'a', type: 'page' }), makeItem({ id: 'b', type: 'file' })], context());
    expect(ids(entries)).toEqual(['star', 'download', 'move-to', 'duplicate', 'tag', 'copy', 'cut', 'copy-to', 'compress', 'delete']);
    expect(entries.find((entry) => entry.id === 'move-to')?.heading).toBe('2 items');
  });

  it('offers Color only for types that can be styled, and for a selection only when all of it can', () => {
    const color = (...types: Array<'folder' | 'page' | 'tasks' | 'whiteboard' | 'file'>) =>
      ids(buildItemMenu(types.map((type, i) => makeItem({ id: `i${i}`, type })), context())).includes('color');
    for (const type of ['folder', 'page', 'tasks', 'whiteboard'] as const) expect(color(type)).toBe(true);
    expect(color('file')).toBe(false);
    expect(color('page', 'tasks', 'folder')).toBe(true);
    expect(color('page', 'file')).toBe(false);
    const pageFolder = buildItemMenu([makeItem({ id: 'pf', type: 'folder', index: 'idx' })], context());
    expect(ids(pageFolder)).toContain('color');
  });

  it('offers offline only when every selected item can be kept offline', () => {
    const offline = (...types: Array<'folder' | 'page' | 'file'>) =>
      ids(buildItemMenu(types.map((type, i) => makeItem({ id: `i${i}`, type })), context())).includes('offline');
    expect(offline('file', 'folder')).toBe(true);
    expect(offline('file', 'page')).toBe(false);
  });

  it('is the same list wherever it is asked for', () => {
    const items = [makeItem({ id: 'a', type: 'page' })];
    expect(ids(buildItemMenu(items, context()))).toEqual(ids(buildItemMenu(items, context({ anchor: { x: 99, y: 99 } }))));
  });

  it('locks rename, move, copy here and delete for system folders', () => {
    const entries = buildItemMenu([makeItem({ id: 'p', type: 'folder', name: 'Pages', system: 'pages' })], context());
    const disabled = entries.filter((entry) => entry.disabled).map((entry) => entry.id);
    expect(disabled).toEqual(['rename', 'move-to', 'duplicate', 'cut', 'delete']);
    expect(entries.find((entry) => entry.id === 'open')?.disabled).toBeFalsy();
  });

  it('turns Star into its opposite when every item has them', () => {
    const entries = buildItemMenu([makeItem({ id: 'a' })], context({ isStarred: () => true }));
    expect(entries.find((entry) => entry.id === 'star')?.label).toBe('Unstar');
    const some = buildItemMenu([makeItem({ id: 'a' }), makeItem({ id: 'b' })], context({ isStarred: (id) => id === 'a' }));
    expect(some.find((entry) => entry.id === 'star')?.label).toBe('Star');
  });

  it('names one flag one way per surface: Star everywhere in Drive, Favorite with the heart in Photos', () => {
    const photo = makeItem({ id: 'p', type: 'file', name: 'a.jpg', mime: 'image/jpeg' });
    const quick = (favorites: boolean, starred = false) => buildItemMenu([photo], context({ favorites, isStarred: () => starred })).find((entry) => entry.id === 'star');
    expect(quick(false)?.label).toBe('Star');
    expect(quick(false, true)?.label).toBe('Unstar');
    expect(quick(true)?.label).toBe('Favorite');
    expect(quick(true, true)?.label).toBe('Unfavorite');
    // Without the flag the page decides: jsdom's page is not Photos.
    expect(buildItemMenu([photo], context()).find((entry) => entry.id === 'star')?.label).toBe('Star');
    // The toast follows the name: a Favorite says "Added … to Favorites".
    const ctx = context({ favorites: true });
    buildItemMenu([photo], ctx).find((entry) => entry.id === 'star')?.onSelect();
    expect(ctx.cmd.toggleStar).toHaveBeenLastCalledWith([photo], false, true);
  });

  it('offers New smart folder inside on a plain folder, and Edit rules on a smart folder', () => {
    const cmd = commands();
    const folder = makeItem({ id: 'f', type: 'folder', index: '' });
    const entries = buildItemMenu([folder], context({}, cmd));
    expect(ids(entries)).toContain('new-smart');
    entries.find((e) => e.id === 'new-smart')?.onSelect();
    expect(cmd.newSmartInside).toHaveBeenCalledWith(folder);
    expect(ids(buildItemMenu([makeItem({ id: 'f', type: 'folder', index: 'idx' })], context()))).not.toContain('new-smart');
    const smart = makeItem({ id: 's', type: 'smart', name: 'Soon.dsmart' });
    const smartEntries = buildItemMenu([smart], context({}, cmd));
    smartEntries.find((e) => e.id === 'edit-rules')?.onSelect();
    expect(cmd.editRules).toHaveBeenCalledWith(smart);
  });

  it('offers no manual convert-to-page-folder action on a page', () => {
    const page = makeItem({ id: 'pg', type: 'page' });
    expect(ids(buildItemMenu([page], context()))).not.toContain('promote');
  });

  it('adds Add subpage for a page and a page folder, and runs it on the item', () => {
    const cmd = commands();
    const page = makeItem({ id: 'pg', type: 'page' });
    const entries = buildItemMenu([page], context({}, cmd));
    entries.find((entry) => entry.id === 'add-subpage')?.onSelect();
    expect(cmd.addSubpage).toHaveBeenCalledWith(page);
    expect(ids(buildItemMenu([makeItem({ id: 'f', type: 'folder', index: 'idx' })], context()))).toContain('add-subpage');
    expect(ids(buildItemMenu([makeItem({ id: 'f', type: 'folder', index: '' })], context()))).not.toContain('add-subpage');
    expect(ids(buildItemMenu([page, makeItem({ id: 'p2', type: 'page' })], context()))).not.toContain('add-subpage');
  });

  it('offers Export as Markdown for a page, and for a page folder the index page only', () => {
    const cmd = commands();
    const page = makeItem({ id: 'pg', type: 'page' });
    const entry = buildItemMenu([page], context({}, cmd)).find((e) => e.id === 'export-markdown');
    expect(entry?.label).toBe('Export as Markdown');
    entry?.onSelect();
    expect(cmd.exportMarkdown).toHaveBeenCalledWith(page);
    const folder = makeItem({ id: 'f', type: 'folder', index: 'idx' });
    expect(buildItemMenu([folder], context()).find((e) => e.id === 'export-markdown')?.label).toBe('Export as Markdown');
    expect(ids(buildItemMenu([folder], context()))).toContain('versions');
    expect(ids(buildItemMenu([makeItem({ id: 'f', type: 'folder', index: '' })], context()))).not.toContain('export-markdown');
    expect(ids(buildItemMenu([makeItem({ id: 'd', type: 'tasks' })], context()))).not.toContain('export-markdown');
  });

  it('adds the folder action of the registry for a page folder that holds only its index', () => {
    const onlyIndex = makeItem({ id: 'f', type: 'folder', index: 'idx', nativeCount: 1, lazyCount: 0 });
    expect(ids(buildItemMenu([onlyIndex], context()))).toContain('demote');
    expect(ids(buildItemMenu([makeItem({ id: 'f', type: 'folder', index: 'idx', nativeCount: 2 })], context()))).not.toContain('demote');
    expect(ids(buildItemMenu([makeItem({ id: 'f', type: 'folder', index: '', nativeCount: 1 })], context()))).not.toContain('demote');
  });

  it('adds the task list actions of the registry and runs them on the list', () => {
    const cmd = commands();
    const list = makeItem({ id: 'l', type: 'tasks', name: 'Work.dtasks' });
    const entries = buildItemMenu([list], context({}, cmd));
    expect(ids(entries)).toContain('manage-sections');
    expect(ids(entries)).toContain('clear-completed');
    entries.find((entry) => entry.id === 'manage-sections')?.onSelect();
    entries.find((entry) => entry.id === 'clear-completed')?.onSelect();
    expect(cmd.manageSections).toHaveBeenCalledWith(list);
    expect(cmd.clearCompleted).toHaveBeenCalledWith(list);
    expect(ids(buildItemMenu([makeItem({ id: 'p', type: 'page' })], context()))).not.toContain('manage-sections');
  });

  it('runs the command of each entry on the items', () => {
    const cmd = commands();
    const item = makeItem({ id: 'a', type: 'page' });
    const entries = buildItemMenu([item], context({}, cmd));
    const run = (id: string) => entries.find((entry) => entry.id === id)?.onSelect();
    run('open');
    run('share');
    run('rename');
    run('move-to');
    run('copy-to');
    run('copy');
    run('duplicate');
    run('star');
    run('tag');
    run('color');
    run('info');
    run('delete');
    run('download');
    expect(cmd.open).toHaveBeenCalledWith(item);
    expect(cmd.share).toHaveBeenCalledWith(item);
    expect(cmd.rename).toHaveBeenCalledWith(item);
    expect(cmd.moveTo).toHaveBeenCalledWith([item]);
    expect(cmd.copyTo).toHaveBeenCalledWith([item]);
    expect(cmd.duplicate).toHaveBeenCalledWith([item]);
    expect(cmd.toggleStar).toHaveBeenCalledWith([item], false, false);
    expect(cmd.tag).toHaveBeenCalledWith([item], { x: 1, y: 2 });
    expect(cmd.color).toHaveBeenCalledWith([item], { x: 1, y: 2 });
    expect(cmd.info).toHaveBeenCalledWith(item);
    expect(cmd.trash).toHaveBeenCalledWith([item]);
    expect(cmd.download).toHaveBeenCalledWith([item]);
  });

  it('offers Available offline for files and folders only, and flips its label once kept', () => {
    const file = makeItem({ id: 'a', type: 'file', name: 'a.pdf' });
    const entries = buildItemMenu([file], context());
    expect(entries.find((entry) => entry.id === 'offline')?.label).toBe('Make available offline');
    expect(ids(buildItemMenu([makeItem({ id: 'p', type: 'page' })], context()))).not.toContain('offline');
    expect(ids(buildItemMenu([makeItem({ id: 'f', type: 'folder' }), makeItem({ id: 'p', type: 'page' })], context()))).not.toContain('offline');

    const kept = context({ isOffline: () => true });
    const entry = buildItemMenu([file], kept).find((e) => e.id === 'offline');
    expect(entry?.label).toBe('Remove offline copy');
    entry?.onSelect();
    expect(kept.cmd.toggleOffline).toHaveBeenCalledWith([file]);
  });

  it('labels the destructive row "Move to Trash"', () => {
    const entries = buildItemMenu([makeItem({ id: 'a' })], context());
    expect(entries.find((entry) => entry.id === 'delete')?.label).toBe('Move to Trash');
  });

  it('offers Copy link on every single item and Versions only where the type keeps a history', () => {
    const labelsOf = (item: Parameters<typeof makeItem>[0]) => buildMenu([makeItem(item)], context()).map((entry) => entry.label);
    for (const item of [{ type: 'file' as const, name: 'a.pdf' }, { type: 'page' as const }, { type: 'whiteboard' as const }]) {
      expect(labelsOf({ id: 'x', ...item })).toEqual(expect.arrayContaining(['Copy link', 'Versions']));
    }
    for (const type of ['folder', 'tasks', 'base', 'smart'] as const) {
      const labels = labelsOf({ id: 'x', type });
      expect(labels).toContain('Copy link');
      expect(labels).not.toContain('Versions');
    }
  });

  it('gives an album its own short menu: Open, Rename, Set cover, Share, Download, Delete (a smart album has no cover or zip)', () => {
    const manual = makeItem({ id: 'al', type: 'album', name: 'Trip.dalbum', excerpt: '' });
    const ctx = context();
    const entries = buildItemMenu([manual], ctx);
    expect(entries.map((e) => e.label)).toEqual(['Open', 'Rename', 'Set cover', 'Share…', 'Download', 'Delete']);
    entries.find((e) => e.id === 'rename')?.onSelect();
    entries.find((e) => e.id === 'share')?.onSelect();
    entries.find((e) => e.id === 'delete')?.onSelect();
    expect(ctx.cmd.rename).toHaveBeenCalledWith(manual);
    expect(ctx.cmd.share).toHaveBeenCalledWith(manual);
    expect(ctx.cmd.trash).toHaveBeenCalledWith([manual]);
    const smart = makeItem({ id: 'sa', type: 'album', name: 'Lisbon.dalbum', excerpt: 'Smart album · place is Lisbon' });
    expect(buildItemMenu([smart], context()).map((e) => e.label)).toEqual(['Open', 'Rename', 'Share…', 'Delete']);
  });

  it('runs the commands of Copy link and Versions with the item, and offers neither for a selection', () => {
    const file = makeItem({ id: 'a', type: 'file', name: 'a.pdf' });
    const ctx = context();
    const entries = buildItemMenu([file], ctx);
    entries.find((e) => e.id === 'copy-link')?.onSelect();
    entries.find((e) => e.id === 'versions')?.onSelect();
    expect(ctx.cmd.copyLink).toHaveBeenCalledWith(file);
    expect(ctx.cmd.versions).toHaveBeenCalledWith(file);
    const many = ids(buildItemMenu([file, makeItem({ id: 'b', type: 'file', name: 'b.pdf' })], context()));
    expect(many).not.toContain('copy-link');
    expect(many).not.toContain('versions');
  });

  it('colors Delete as a danger', () => {
    const entries = buildItemMenu([makeItem({ id: 'a' })], context());
    expect(entries.find((entry) => entry.id === 'delete')?.danger).toBe(true);
    expect(entries.filter((entry) => entry.danger)).toHaveLength(1);
  });

  it('returns nothing for no items', () => {
    expect(buildItemMenu([], context())).toEqual([]);
  });
});

describe('quick row', () => {
  const quick = (item: Parameters<typeof makeItem>[0]) => quickActionsOf([makeItem(item)]);

  it('is chosen by the type through the registry', () => {
    expect(quick({ id: 'f', type: 'file', name: 'a.pdf' })).toEqual(['preview', 'share', 'star', 'download']);
    expect(quick({ id: 'd', type: 'folder', index: '' })).toEqual(['new', 'share', 'star', 'download']);
    expect(quick({ id: 'p', type: 'page' })).toEqual(['open', 'share', 'star', 'download']);
    expect(quick({ id: 'pf', type: 'folder', index: 'idx' })).toEqual(['open', 'share', 'star', 'download']);
    for (const type of ['tasks', 'whiteboard', 'base', 'smart', 'album'] as const) expect(quick({ id: type, type })).toEqual(['open', 'share', 'star', 'download']);
  });

  it('shows only Star and Download for a selection', () => {
    expect(quickActionsOf([makeItem({ id: 'a', type: 'page' }), makeItem({ id: 'b', type: 'file' })])).toEqual(['star', 'download']);
  });

  it('is flagged in the entries and runs the command', () => {
    const cmd = commands();
    const folder = makeItem({ id: 'f', type: 'folder', index: '' });
    const entries = buildItemMenu([folder], context({}, cmd));
    expect(entries.slice(0, 4).every((entry) => entry.quick)).toBe(true);
    expect(entries.slice(4).some((entry) => entry.quick)).toBe(false);
    entries.find((entry) => entry.id === 'new')?.onSelect();
    expect(cmd.newFolderIn).toHaveBeenCalledWith(folder);
  });

  it('puts the color row after Color… for a styleable item, with its hue selected', () => {
    const cmd = commands();
    const page = makeItem({ id: 'a', type: 'page', color: '#ef4444' });
    const entries = buildItemMenu([page], context({}, cmd));
    const row = entries.find((entry) => entry.id === 'color-row');
    expect(row?.swatches?.value).toBe('red');
    row?.swatches?.onPick('teal');
    expect(cmd.setColor).toHaveBeenCalledWith([page], 'teal');
    expect(ids(buildItemMenu([makeItem({ id: 'f', type: 'file' })], context()))).not.toContain('color-row');
  });

  it('ends with the destructive entry', () => {
    const entries = buildItemMenu([makeItem({ id: 'a', type: 'page' })], context());
    expect(entries[entries.length - 1]?.id).toBe('delete');
  });
});

describe('menu icons', () => {
  /** The Drift line drawing name of an entry's icon. */
  const lineOf = (entry: MenuEntry): string | undefined => (isValidElement(entry.icon) ? (entry.icon as ReactElement<{ name: string }>).props.name : undefined);

  it.each([
    ['a page', makeItem({ id: 'a', type: 'page' })],
    ['a tasks list', makeItem({ id: 't', type: 'tasks' })],
    ['a page folder', makeItem({ id: 'f', type: 'folder', index: 'i', nativeCount: 1 })],
    ['a plain folder', makeItem({ id: 'g', type: 'folder' })],
    ['a smart folder', makeItem({ id: 's', type: 'smart' })],
    ['a zip', makeItem({ id: 'z', type: 'file', name: 'a.zip', mime: 'application/zip' })],
  ])('gives every entry of %s its own Drift line drawing', (_name, item) => {
    const entries = buildItemMenu([item], context()).filter((entry) => entry.icon !== undefined);
    const names = entries.map(lineOf);
    expect(names.every((name) => name !== undefined)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });

  it('takes a type action\'s drawing from the registry', () => {
    const entries = buildItemMenu([makeItem({ id: 's', type: 'smart' })], context());
    expect(lineOf(entries.find((entry) => entry.id === 'edit-rules') as MenuEntry)).toBe('filter');
  });
});
