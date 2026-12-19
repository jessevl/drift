/**
 * @file tree.test.ts
 * @description Tests the tree selectors on fixture trees: children in each sort (stable), deleted and hidden items excluded, breadcrumbs, the drive tree with lazy folders, lookup by path.
 * Ported from planneer@a73f6b2:frontend/src/lib/treeUtils.test.ts
 *
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { makeItem, treeSnapshot } from '@/test-utils/items';
import { breadcrumbs, buildChildIndex, childKey, childrenOf, driveTree, isRootLevel, itemByPath, ROOT_KEY, snapshotOf, withVisited } from './tree';

const ids = (items: Array<{ id: string }>) => items.map((i) => i.id);

describe('isRootLevel / ROOT_KEY', () => {
  it.each([[null], [undefined], ['']])('treats %s as the root', (value) => {
    expect(isRootLevel(value)).toBe(true);
  });

  it.each([['abc123'], ['parent-id'], ['0'], [' ']])('treats %j as a folder', (value) => {
    expect(isRootLevel(value)).toBe(false);
  });

  it('keys the root of the child index as ROOT', () => {
    expect(ROOT_KEY).toBe('ROOT');
    expect(childKey('')).toBe('ROOT');
    expect(childKey('f1')).toBe('f1');
  });
});

describe('buildChildIndex / snapshotOf', () => {
  it('groups item ids by parent', () => {
    const snapshot = snapshotOf([makeItem({ id: 'a' }), makeItem({ id: 'b', parent: 'a' }), makeItem({ id: 'c', parent: 'a' })]);
    expect(snapshot.childIds[ROOT_KEY]).toEqual(['a']);
    expect(snapshot.childIds.a).toEqual(['b', 'c']);
    expect(buildChildIndex(snapshot.byId)).toEqual(snapshot.childIds);
  });
});

describe('withVisited', () => {
  it('adds the folders known from opening them, the synced rows winning, and keeps the synced children', () => {
    const synced = treeSnapshot({ A: { type: 'folder', children: { B: {} } } });
    const visitedA = makeItem({ id: 'A', type: 'folder', name: 'Old name' });
    const visitedF = makeItem({ id: 'F', type: 'folder', name: 'Files only' });
    const merged = withVisited(synced, { A: visitedA, F: visitedF });
    expect(merged.byId.A?.name).toBe(synced.byId.A?.name);
    expect(merged.byId.F).toBe(visitedF);
    expect(merged.childIds).toBe(synced.childIds);
    expect(withVisited(synced, {})).toBe(synced);
  });
});

describe('childrenOf', () => {
  const snapshot = treeSnapshot({
    docs: {
      children: {
        zeta: { type: 'folder', name: 'Zeta' },
        Alpha: { type: 'folder', name: 'alpha' },
        'b-page': { name: 'banana.dpage', fields: { updated: '2026-02-01 00:00:00.000Z', size: 30, order: 2 } },
        'a-page': { name: 'Apple.dpage', fields: { updated: '2026-03-01 00:00:00.000Z', size: 10, order: 1 } },
        'c-page': { name: 'cherry.dpage', fields: { updated: '2026-01-01 00:00:00.000Z', size: 20, order: 3 } },
        trashed: { name: 'old.dpage', fields: { deleted: '2026-01-01 00:00:00.000Z' } },
        junk: { name: '._junk', fields: { hidden: true } },
      },
    },
  });

  it('lists live visible children only, folders first by name without regard to case', () => {
    expect(ids(childrenOf(snapshot, 'docs'))).toEqual(['Alpha', 'zeta', 'a-page', 'b-page', 'c-page']);
  });

  it('reverses the names in descending order but keeps folders first', () => {
    expect(ids(childrenOf(snapshot, 'docs', { by: 'name', dir: 'desc' }))).toEqual(['zeta', 'Alpha', 'c-page', 'b-page', 'a-page']);
  });

  it('sorts by updated, size and manual order within the folders and the files, folders first', () => {
    expect(ids(childrenOf(snapshot, 'docs', { by: 'updated', dir: 'desc' })).slice(2)).toEqual(['a-page', 'b-page', 'c-page']);
    expect(ids(childrenOf(snapshot, 'docs', { by: 'size', dir: 'desc' })).slice(2, 5)).toEqual(['b-page', 'c-page', 'a-page']);
    expect(ids(childrenOf(snapshot, 'docs', { by: 'order', dir: 'asc' })).slice(2)).toEqual(['a-page', 'b-page', 'c-page']);
    for (const by of ['updated', 'size', 'order'] as const) {
      for (const dir of ['asc', 'desc'] as const) {
        expect(ids(childrenOf(snapshot, 'docs', { by, dir })).slice(0, 2).sort()).toEqual(['Alpha', 'zeta']);
      }
    }
  });

  it('breaks ties by name, then id, in the same direction, so the order is stable', () => {
    const tied = treeSnapshot({
      f: { children: { b: { name: 'same.dpage' }, a: { name: 'Same.dpage' }, c: { name: 'other.dpage' } } },
    });
    expect(ids(childrenOf(tied, 'f', { by: 'size', dir: 'asc' }))).toEqual(['a', 'b', 'c']);
    expect(ids(childrenOf(tied, 'f', { by: 'size', dir: 'desc' }))).toEqual(['c', 'b', 'a']);
    expect(ids(childrenOf(tied, 'f', { by: 'order', dir: 'asc' }))).toEqual(['c', 'a', 'b']);
    // The result does not depend on the order items arrived in.
    const shuffled = snapshotOf([...Object.values(tied.byId)].reverse());
    expect(ids(childrenOf(shuffled, 'f', { by: 'size', dir: 'asc' }))).toEqual(['a', 'b', 'c']);
  });

  it('lists the workspace root for an empty or null parent', () => {
    expect(ids(childrenOf(snapshot, ''))).toEqual(['docs']);
    expect(ids(childrenOf(snapshot, null))).toEqual(['docs']);
  });

  it('returns nothing for an unknown folder', () => {
    expect(childrenOf(snapshot, 'nope')).toEqual([]);
  });
});

describe('breadcrumbs', () => {
  const snapshot = treeSnapshot({ a: { children: { b: { children: { c: { name: 'Plan.dpage' } } } } }, solo: {} });

  it('lists the ancestors from the root down to the parent', () => {
    expect(breadcrumbs(snapshot, 'c').map((b) => b.id)).toEqual(['a', 'b']);
    expect(breadcrumbs(snapshot, 'c')[1]).toMatchObject({ name: 'b', type: 'folder' });
  });

  it('is empty at the root and for unknown items', () => {
    expect(breadcrumbs(snapshot, 'solo')).toEqual([]);
    expect(breadcrumbs(snapshot, 'a')).toEqual([]);
    expect(breadcrumbs(snapshot, 'nope')).toEqual([]);
  });

  it('stops where an ancestor is not synced', () => {
    const partial = snapshotOf([makeItem({ id: 'c', parent: 'b' }), makeItem({ id: 'b', type: 'folder', parent: 'missing' })]);
    expect(breadcrumbs(partial, 'c').map((b) => b.id)).toEqual(['b']);
  });

  it('survives a cycle', () => {
    const cyclic = snapshotOf([makeItem({ id: 'x', type: 'folder', parent: 'y' }), makeItem({ id: 'y', type: 'folder', parent: 'x' })]);
    expect(breadcrumbs(cyclic, 'x').map((b) => b.id)).toEqual(['y']);
  });
});

describe('driveTree', () => {
  const snapshot = treeSnapshot({
    work: {
      fields: { lazyCount: 3 },
      children: {
        plans: { children: { 'plan-page': {} } },
        archive: { type: 'folder', fields: { lazyCount: 5 } },
        gone: { type: 'folder', fields: { deleted: '2026-01-01 00:00:00.000Z' } },
        'notes-page': {},
      },
    },
    empty: { type: 'folder' },
  });

  it('holds synced folders only, collapsed by default', () => {
    const tree = driveTree(snapshot, new Set());
    expect(tree.map((n) => n.item.id)).toEqual(['empty', 'work']);
    expect(tree.every((n) => n.children.length === 0)).toBe(true);
  });

  it('shows the folders under an expanded folder, and not pages, files or deleted folders', () => {
    const tree = driveTree(snapshot, new Set(['work']));
    const work = tree.find((n) => n.item.id === 'work');
    expect(work?.expanded).toBe(true);
    expect(work?.children.map((n) => n.item.id)).toEqual(['archive', 'plans']);
    expect(work?.children.map((n) => n.depth)).toEqual([1, 1]);
  });

  it('leaves page folders (.dpages) out of the tree, as it does files', () => {
    const withPages = treeSnapshot({
      docs: { children: { sub: { type: 'folder' }, wiki: { index: 'wiki-index', children: { 'wiki-index': {}, 'wiki-sub': {} } } } },
      book: { index: 'book-index', children: { 'book-index': {}, 'book-sub': {} } },
    });
    const tree = driveTree(withPages, new Set(['docs', 'book', 'wiki']));
    expect(tree.map((n) => n.item.id)).toEqual(['docs']);
    expect(tree[0]?.children.map((n) => n.item.id)).toEqual(['sub']);
  });

  it('makes a folder expandable when it has subfolders or children this device has not loaded', () => {
    const work = driveTree(snapshot, new Set(['work'])).find((n) => n.item.id === 'work');
    expect(work).toMatchObject({ expandable: true, hasLazyChildren: true });
    const [archive, plans] = work?.children ?? [];
    expect(archive).toMatchObject({ expandable: true, hasLazyChildren: true }); // only lazy children
    expect(plans).toMatchObject({ expandable: false, hasLazyChildren: false }); // only a page
    expect(driveTree(snapshot, new Set()).find((n) => n.item.id === 'empty')).toMatchObject({ expandable: false });
  });
});

describe('driveTree with folders loaded from listings', () => {
  const snapshot = treeSnapshot({ work: { fields: { lazyCount: 2 }, children: { plans: {type: 'folder'} } } });
  const lazy = (id: string, name: string, parent: string, lazyCount = 0) => makeItem({ id, type: 'folder', name, parent, lazyCount });
  const listings: Record<string, ReturnType<typeof lazy>[]> = {
    '': [lazy('photos', 'Photos', '', 40)],
    work: [lazy('archive', 'Archive', 'work', 1), lazy('plans', 'Plans', 'work')],
    photos: [lazy('trip', 'Trip', 'photos')],
  };
  const folders = (id: string) => listings[id] ?? [];

  it('adds unsynced folders beside the synced ones, in name order, without repeating a synced folder', () => {
    const tree = driveTree(snapshot, new Set(['work']), folders);
    expect(tree.map((n) => n.item.id)).toEqual(['photos', 'work']);
    expect(tree[1]?.children.map((n) => n.item.id)).toEqual(['archive', 'plans']);
    expect(tree[1]?.children[1]?.item.name).toBe('plans'); // the synced version wins
  });

  it('expands an unsynced folder from its own listing', () => {
    const tree = driveTree(snapshot, new Set(['photos']), folders);
    const photos = tree.find((n) => n.item.id === 'photos');
    expect(photos).toMatchObject({ expandable: true, hasLazyChildren: true });
    expect(photos?.children.map((n) => n.item.id)).toEqual(['trip']);
  });

  it('is expandable once a listing shows it has subfolders', () => {
    const tree = driveTree(treeSnapshot({ lonely: { type: 'folder' } }), new Set(), (id) => (id === 'lonely' ? [lazy('inner', 'Inner', 'lonely')] : []));
    expect(tree[0]).toMatchObject({ expandable: true, hasLazyChildren: false });
  });
});

describe('itemByPath', () => {
  const snapshot = treeSnapshot({ Projects: { children: { Q4: { children: { 'Plan.dpage': { name: 'Plan.dpage' } } } } } });

  it('walks names from the root without regard to case', () => {
    expect(itemByPath(snapshot, '/Projects/Q4/Plan.dpage')?.id).toBe('Plan.dpage');
    expect(itemByPath(snapshot, 'projects/q4/plan.DPAGE')?.id).toBe('Plan.dpage');
    expect(itemByPath(snapshot, '/Projects')?.id).toBe('Projects');
  });

  it('finds nothing for a missing step, an empty path or a deleted item', () => {
    expect(itemByPath(snapshot, '/Projects/Q5')).toBeUndefined();
    expect(itemByPath(snapshot, '/')).toBeUndefined();
    expect(itemByPath(snapshot, '')).toBeUndefined();
    const withTrash = snapshotOf(Object.values(snapshot.byId).map((i) => (i.id === 'Q4' ? { ...i, deleted: '2026-01-01 00:00:00.000Z' } : i)));
    expect(itemByPath(withTrash, '/Projects/Q4')).toBeUndefined();
  });
});
