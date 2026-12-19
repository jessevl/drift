/**
 * @file crumbs.test.ts
 * @description Tests the stage header's breadcrumb trail for the views, drive sections, folders and items, and the docked bar's trail below the view while the pane docks.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { crumbsBelowView, crumbsFor } from './crumbs';

const snapshot = treeSnapshot({
  Pages: { fields: { system: 'pages' }, children: { Handbook: { children: { 'Setup.dpage': { name: 'Setup guide.dpage' } } } } },
  Board: { type: 'whiteboard' },
  Renovation: { children: { Budget: { type: 'base', name: 'Budget tracker.dbase' } } },
});

const labels = (path: string) => crumbsFor(path, snapshot).map((c) => c.label);

describe('crumbsFor', () => {
  it('names the view at a view root', () => {
    expect(crumbsFor('/', snapshot)).toEqual([{ key: 'home', label: 'Home', href: '/', current: true }]);
    expect(crumbsFor('/drive/f/Pages', snapshot)[0]).toMatchObject({ label: 'Drive', href: '/drive', current: false });
    expect(labels('/drive')).toEqual(['Drive']);
    expect(labels('/whiteboards')).toEqual(['Whiteboards']);
    expect(crumbsFor('/drive', snapshot)[0]?.current).toBe(true);
  });

  it('reads a linked folder as a place under the Drive', () => {
    expect(crumbsFor('/drive/linked/Synology%20Drive', snapshot)).toEqual([
      { key: 'view-drive', label: 'Drive', href: '/drive' },
      { key: 'linked-Synology Drive', label: 'Synology Drive', current: true },
    ]);
  });

  it('reads Settings, then the open section', () => {
    expect(crumbsFor('/settings/storage', snapshot)).toEqual([
      { key: 'view-settings', label: 'Settings', href: '/settings', current: false },
      { key: 'settings-storage', label: 'Storage', current: true },
    ]);
    expect(labels('/settings/nope')).toEqual(['Settings']);
  });

  it('gives the Pages, Whiteboards and Bases landings a quiet count and no icon before the name', () => {
    expect(crumbsFor('/whiteboards', snapshot)[0]).toMatchObject({ count: '1 board' });
    expect(crumbsFor('/bases', snapshot)[0]).toMatchObject({ count: '1 base' });
    expect(crumbsFor('/pages', snapshot)[0]).toMatchObject({ count: '1 page' });
    // The Drive and an open item have neither.
    expect(crumbsFor('/drive', snapshot)[0]?.count).toBeUndefined();
    expect(crumbsFor('/pages', snapshot)[0]).not.toHaveProperty('line');
    expect(crumbsFor('/i/Board', snapshot)[0]?.count).toBeUndefined();
  });

  it('names Photos, with no icon, then Albums, Memories or the album', () => {
    const photos = crumbsFor('/drive/photos', snapshot);
    expect(photos).toHaveLength(1);
    expect(photos[0]).toMatchObject({ label: 'Photos', href: '/drive/photos', current: true });
    expect(photos[0]).not.toHaveProperty('icon');
    expect(labels('/drive/photos/albums')).toEqual(['Photos', 'Albums']);
    expect(labels('/drive/photos/map')).toEqual(['Photos', 'Places']);
    expect(crumbsFor('/drive/photos/albums', snapshot)[0]).toMatchObject({ current: false, href: '/drive/photos' });
    expect(labels('/drive/photos/memories')).toEqual(['Photos', 'Memories']);
    expect(labels('/drive/photos/memory/abc')).toEqual(['Photos', 'Memories']);
    expect(labels('/drive/photos/people')).toEqual(['Photos', 'People']);
    expect(labels('/drive/photos/people/abc')).toEqual(['Photos', 'People']);
    expect(labels('/drive/photos/people/review')).toEqual(['Photos', 'People', 'Review matches']);
    expect(crumbsFor('/drive/photos/people/review', snapshot)[1]).toMatchObject({ current: false, href: '/drive/photos/people' });
    const withAlbum = treeSnapshot({ Lisbon: { type: 'album', name: 'Lisbon.dalbum' } });
    expect(crumbsFor('/i/Lisbon', withAlbum).map((c) => c.label)).toEqual(['Photos', 'Lisbon']);
    expect(crumbsFor('/i/Lisbon', withAlbum).at(-1)).toMatchObject({ current: true, item: { type: 'album' } });
  });

  it('keeps a base crumb plain: the base view draws the icon and name buttons in its title row', () => {
    const last = crumbsFor('/i/Budget', snapshot).at(-1);
    expect(last).toMatchObject({ label: 'Budget tracker.dbase', nameType: 'base', current: true });
    expect(last?.styleTarget).toBeUndefined();
    expect(last?.item).toBeUndefined();
  });

  it('adds the drive section or task filter', () => {
    expect(labels('/drive/trash')).toEqual(['Drive', 'Trash']);
    expect(labels('/drive/recent')).toEqual(['Drive', 'Recent']);
    expect(labels('/tasks/today')).toEqual(['Tasks', 'Today']);
    expect(crumbsFor('/tasks/today', snapshot)[0]?.current).toBe(false);
    expect(labels('/tasks')).toEqual(['Tasks', 'Today']);
    expect(crumbsFor('/tasks', snapshot).at(-1)?.current).toBe(true);
  });

  it('lists the folders above a folder and the folder itself', () => {
    expect(labels('/drive/f/Handbook')).toEqual(['Drive', 'Pages', 'Handbook']);
    expect(labels('/drive/f/Pages')).toEqual(['Drive', 'Pages']);
    const last = crumbsFor('/drive/f/Handbook', snapshot).at(-1);
    expect(last).toMatchObject({ current: true, item: { type: 'folder' } });
  });

  it('lets the drive folder crumbs branch to their sibling folders', () => {
    const crumbs = crumbsFor('/drive/f/Handbook', snapshot);
    expect(crumbs[0]?.siblings).toBeUndefined();
    expect(crumbs[1]?.siblings).toEqual({ parentId: '', currentId: 'Pages' });
    expect(crumbs[2]?.siblings).toEqual({ parentId: 'Pages', currentId: 'Handbook' });
  });

  it('puts an item in the view of its type, with its glyph on the last crumb and its extension kept', () => {
    expect(labels('/i/Setup.dpage')).toEqual(['Pages', 'Handbook', 'Setup guide.dpage']);
    expect(crumbsFor('/i/Setup.dpage', snapshot).at(-1)).toMatchObject({ item: { type: 'page' }, current: true, href: '/i/Setup.dpage' });
    expect(labels('/i/Board')).toEqual(['Whiteboards', 'Board.dboard']);
  });

  it('shows the items\' own icons on the crumbs in Pages and the other dedicated views', () => {
    const pages = treeSnapshot({
      Budget: {
        index: 'BudgetPage',
        fields: { nativeCount: 2 },
        children: {
          BudgetPage: { type: 'page', name: 'Budget.dpage', fields: { icon: 'Wallet' } },
          Q1: { type: 'page', name: 'Q1.dpage', fields: { icon: 'Rocket' } },
        },
      },
    });
    const crumbs = crumbsFor('/i/Q1', pages);
    expect(crumbs.map((c) => c.label)).toEqual(['Pages', 'Budget.dpages', 'Q1.dpage']);
    expect(crumbs[1]).toMatchObject({ item: { id: 'BudgetPage', icon: 'Wallet' }, customIcon: true });
    expect(crumbs[2]).toMatchObject({ item: { icon: 'Rocket' }, customIcon: true });
    expect(crumbsFor('/drive/f/Pages', snapshot).at(-1)?.customIcon).toBeUndefined();
    expect(crumbsFor('/i/Board', snapshot).at(-1)).toMatchObject({ customIcon: true, styleTarget: { id: 'Board' } });
    expect(crumbsFor('/drive/f/Pages', snapshot).at(-1)?.styleTarget).toBeUndefined();
  });

  it('lets the name of every open item open Move, but not a folder landing', () => {
    expect(crumbsFor('/i/Board', snapshot).at(-1)?.moveTarget?.id).toBe('Board');
    expect(crumbsFor('/drive/f/Pages', snapshot).at(-1)?.moveTarget).toBeUndefined();
  });

  it('names an item that is not on this device', () => {
    expect(labels('/i/missing')).toEqual(['Drive', 'Item']);
    expect(labels('/drive/f/missing')).toEqual(['Drive', 'Folder']);
  });

  it('lets items be dropped on the drive and on the folders above the open one, not on the home view', () => {
    expect(crumbsFor('/drive', snapshot)[0]?.drop).toEqual({ id: '', name: 'Drive', container: null });
    expect(crumbsFor('/', snapshot)[0]?.drop).toBeUndefined();
    const crumbs = crumbsFor('/drive/f/Handbook', snapshot);
    expect(crumbs.map((c) => c.drop?.id)).toEqual(['', 'Pages', undefined]);
    expect(crumbs[1]?.drop?.container).toMatchObject({ id: 'Pages', type: 'folder', path: '/' });
  });
});

describe('crumbsBelowView', () => {
  const below = (path: string) => crumbsBelowView(crumbsFor(path, snapshot));

  it('starts below the view, which the docked pane names', () => {
    expect(below('/drive/f/Handbook').map((c) => c.label)).toEqual(['Pages', 'Handbook']);
    expect(below('/drive/recent').map((c) => c.label)).toEqual(['Recent']);
    expect(below('/tasks/upcoming').map((c) => c.label)).toEqual(['Upcoming']);
    expect(below('/settings/storage').map((c) => c.label)).toEqual(['Storage']);
    expect(below('/drive/photos/albums').map((c) => c.label)).toEqual(['Albums']);
    expect(below('/drive/linked/NAS').map((c) => c.label)).toEqual(['NAS']);
    // The folders keep their sibling menus and drops without a drive crumb before them.
    expect(below('/drive/f/Handbook')[0]).toMatchObject({ siblings: { parentId: '', currentId: 'Pages' }, drop: { id: 'Pages' } });
  });

  it('keeps the view on its own landing for screen readers only, as the current crumb with its count, and not as a link', () => {
    const pages = crumbsFor('/pages', snapshot);
    expect(crumbsBelowView(pages)).toEqual([{ key: 'view-pages', label: 'Pages', current: true, unseen: true, count: pages[0]?.count }]);
    expect(below('/drive')).toEqual([{ key: 'view-drive', label: 'Drive', current: true, unseen: true }]);
    expect(below('/drive/photos')).toEqual([{ key: 'photos', label: 'Photos', current: true, unseen: true }]);
    expect(below('/settings/nope')[0]).not.toHaveProperty('href');
  });

  it('leaves a trail without the view crumb as it is', () => {
    expect(below('/')).toEqual(crumbsFor('/', snapshot));
  });
});
