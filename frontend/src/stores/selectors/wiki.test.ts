/**
 * @file wiki.test.ts
 * @description Tests the wiki tree, page-folder helpers and list selectors on fixture trees: nested page folders, a page folder with
 * non-page children, pages under plain folders, folders without pages, deleted items, ordering.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { folderOfIndex, indexOf, isPageFolder, movableOf } from './pageFolders';
import { tasksLists, whiteboardGroups, whiteboards } from './lists';
import { hoistSystemGroups, wikiTree, type WikiNode } from './wiki';

/** The tree as nested `kind:key` strings, for readable assertions. */
function shape(nodes: WikiNode[]): unknown[] {
  return nodes.map((n) => (n.children.length > 0 ? { [`${n.kind}:${n.key}`]: shape(n.children) } : `${n.kind}:${n.key}`));
}

const fixture = {
  Handbook: {
    index: 'Handbook-index',
    fields: { icon: '📘' },
    children: {
      'Handbook-index': { name: 'Handbook.dpage', fields: { icon: '📗' } },
      Setup: { fields: { order: 1 } },
      Policies: {
        index: 'Policies-index',
        fields: { order: 2 },
        children: { 'Policies-index': { name: 'Policies.dpage' }, Vacation: {} },
      },
      // Not pages: present in the drive, absent from the wiki.
      Board: { type: 'whiteboard' as const, fields: { order: 3 } },
      Todo: { type: 'tasks' as const, fields: { order: 4 } },
      Scan: { type: 'file' as const, fields: { order: 5 } },
    },
  },
  Projects: {
    children: {
      Alpha: { children: { 'Alpha-notes': {} } },
      EmptyGroup: { children: { Pic: { type: 'file' as const } } },
      Beta: { fields: { order: 1 } },
    },
  },
  OnlyTasks: { children: { Chores: { type: 'tasks' as const } } },
  Loose: {},
};

describe('wikiTree', () => {
  it('collapses page folders, groups plain folders with pages and leaves out folders without pages', () => {
    expect(shape(wikiTree(treeSnapshot(fixture)))).toEqual([
      { 'pageFolder:Handbook': ['page:Setup', { 'pageFolder:Policies': ['page:Vacation'] }] },
      'page:Loose',
      { 'group:Projects': [{ 'group:Alpha': ['page:Alpha-notes'] }, 'page:Beta'] },
    ]);
  });

  it('shows the index page of a page folder as the node, with its own title and icon, and the folder behind it', () => {
    const [handbook] = wikiTree(treeSnapshot(fixture));
    expect(handbook).toMatchObject({ kind: 'pageFolder', key: 'Handbook', depth: 0 });
    expect(handbook?.item).toMatchObject({ id: 'Handbook-index', name: 'Handbook.dpage', icon: '📗' });
    expect(handbook?.folder?.id).toBe('Handbook');
    expect(handbook?.children.map((c) => c.depth)).toEqual([1, 1]);
  });

  it('does not list the index page again among the folder\'s pages', () => {
    const [handbook] = wikiTree(treeSnapshot(fixture));
    expect(handbook?.children.map((c) => c.key)).not.toContain('Handbook-index');
  });

  it('orders siblings by manual order, then name', () => {
    const snapshot = treeSnapshot({ f: { children: { b: { name: 'b.dpage' }, a: { name: 'a.dpage' }, z: { name: 'z.dpage', fields: { order: -1 } } } } });
    expect(shape(wikiTree(snapshot))).toEqual([{ 'group:f': ['page:z', 'page:a', 'page:b'] }]);
  });

  it('leaves out deleted and hidden pages, and the groups they leave empty', () => {
    const snapshot = treeSnapshot({
      keep: { children: { live: {}, dead: { fields: { deleted: '2026-01-01 00:00:00.000Z' } } } },
      empty: { children: { dead: { fields: { deleted: '2026-01-01 00:00:00.000Z' } }, junk: { fields: { hidden: true } } } },
    });
    expect(shape(wikiTree(snapshot))).toEqual([{ 'group:keep': ['page:live'] }]);
  });

  it('treats a folder whose index is gone as a plain folder', () => {
    const snapshot = treeSnapshot({ F: { index: 'missing', children: { Child: {} } } });
    expect(shape(wikiTree(snapshot))).toEqual([{ 'group:F': ['page:Child'] }]);
  });

  it('is empty without pages', () => {
    expect(wikiTree(treeSnapshot({ F: { children: { T: { type: 'tasks' } } } }))).toEqual([]);
  });
});

describe('hoistSystemGroups', () => {
  const snapshot = treeSnapshot({
    Pages: { fields: { system: 'pages' }, children: { First: {}, Folder: { index: 'Folder-index', fields: { order: 5 }, children: { 'Folder-index': { name: 'Folder.dpage' }, Sub: {} } } } },
    Journal: { fields: { system: 'journal' }, children: { Day: {} } },
    Loose: { fields: { order: 1 } },
  });

  it('puts the pages of the named system folder at the top, one level up, in order', () => {
    const tree = hoistSystemGroups(wikiTree(snapshot), ['pages']);
    expect(shape(tree)).toEqual(['page:First', { 'group:Journal': ['page:Day'] }, 'page:Loose', { 'pageFolder:Folder': ['page:Sub'] }]);
    expect(tree.map((n) => n.depth)).toEqual([0, 0, 0, 0]);
    expect(tree.find((n) => n.key === 'Folder')?.children[0]?.depth).toBe(1);
  });

  it('leaves other groups alone', () => {
    expect(shape(hoistSystemGroups(wikiTree(snapshot), []))).toContainEqual({ 'group:Pages': expect.any(Array) });
  });
});

describe('page folder helpers', () => {
  const snapshot = treeSnapshot(fixture);
  const handbook = snapshot.byId.Handbook;
  const index = snapshot.byId['Handbook-index'];

  it('tells page folders from plain folders and pages', () => {
    expect(handbook && isPageFolder(handbook)).toBe(true);
    expect(snapshot.byId.Projects && isPageFolder(snapshot.byId.Projects)).toBe(false);
    expect(index && isPageFolder(index)).toBe(false);
  });

  it('finds the index of a folder and the folder of an index', () => {
    expect(handbook && indexOf(snapshot, handbook)?.id).toBe('Handbook-index');
    expect(index && folderOfIndex(snapshot, index)?.id).toBe('Handbook');
    expect(snapshot.byId.Projects && indexOf(snapshot, snapshot.byId.Projects)).toBeUndefined();
  });

  it('moves an index page as its folder, any other item as itself', () => {
    const setup = snapshot.byId.Setup;
    expect(index && movableOf(snapshot, index).id).toBe('Handbook');
    expect(setup && movableOf(snapshot, setup).id).toBe('Setup');
  });

  it('does not take another page of the folder for the index', () => {
    const setup = snapshot.byId.Setup;
    expect(setup && folderOfIndex(snapshot, setup)).toBeUndefined();
  });

  it('ignores an index that is deleted or has moved out of the folder', () => {
    const deleted = treeSnapshot({ F: { index: 'I', children: { I: { fields: { deleted: '2026-01-01 00:00:00.000Z' } } } } });
    expect(deleted.byId.F && indexOf(deleted, deleted.byId.F)).toBeUndefined();
    const moved = treeSnapshot({ F: { index: 'I', children: {} }, I: {} });
    expect(moved.byId.F && indexOf(moved, moved.byId.F)).toBeUndefined();
  });
});

describe('tasksLists / whiteboards', () => {
  const snapshot = treeSnapshot({
    Tasks: { children: { Inbox: { type: 'tasks', fields: { order: 0 } }, Later: { type: 'tasks', fields: { order: 1 } } } },
    Work: { children: { Sprint: { type: 'tasks' }, Notes: {}, Gone: { type: 'tasks', fields: { deleted: '2026-01-01 00:00:00.000Z' } } } },
    Root: { type: 'tasks' },
    Boards: { children: { B2: { type: 'whiteboard', name: 'Zed.dboard' }, B1: { type: 'whiteboard', name: 'alpha.dboard' } } },
  });

  it('groups every task list by folder, root lists first, then folders by name', () => {
    const groups = tasksLists(snapshot);
    expect(groups.map((g) => g.folder?.id ?? null)).toEqual([null, 'Tasks', 'Work']);
    expect(groups.map((g) => g.lists.map((l) => l.id))).toEqual([['Root'], ['Inbox', 'Later'], ['Sprint']]);
  });

  it('lists whiteboards by name', () => {
    expect(whiteboards(snapshot).map((b) => b.id)).toEqual(['B1', 'B2']);
  });

  it('groups whiteboards by folder', () => {
    const groups = whiteboardGroups(snapshot);
    expect(groups.map((g) => [g.folder?.id, g.lists.map((b) => b.id)])).toEqual([['Boards', ['B1', 'B2']]]);
  });

  it('is empty without lists or boards', () => {
    expect(tasksLists(treeSnapshot({ f: { children: { p: {} } } }))).toEqual([]);
    expect(whiteboards(treeSnapshot({}))).toEqual([]);
  });
});
