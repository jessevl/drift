/**
 * @file typeTree.test.ts
 * @description Tests the pane tree filtered by type: the real folder nesting, folders trimmed to those that hold the type, counts that include what is below, closed folders, the empty-folder switch and the empty filter state.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { typeTree, typeTreeAncestors, typeTreeTotal, type TypeNode } from './typeTree';

const snapshot = treeSnapshot({
  personal: {
    children: {
      renovation: { children: { kitchen: { type: 'whiteboard', name: 'Kitchen.dwhiteboard' }, floors: { type: 'whiteboard', name: 'Floors.dwhiteboard' }, budget: { type: 'page' } } },
      photos: { children: { shot: { type: 'file', name: 'shot.png' } } },
      first: { type: 'whiteboard', name: 'First.dwhiteboard' },
    },
  },
  empty: { children: { note: { type: 'page' } } },
  sheet: { type: 'base', name: 'Sheet.dbase' },
});

const OPEN = { collapsed: new Set<string>() };
const keys = (nodes: readonly TypeNode[]): string[] => nodes.flatMap((node) => [node.key, ...keys(node.children)]);

describe('typeTree', () => {
  it('keeps the real nesting and only the folders that hold the type', () => {
    const tree = typeTree(snapshot, 'whiteboards', OPEN);
    expect(keys(tree)).toEqual(['personal', 'renovation', 'floors', 'kitchen', 'first']);
    expect(tree.map((node) => [node.key, node.kind, node.depth])).toEqual([['personal', 'folder', 0]]);
  });

  it('counts the matching items below a folder, whether it is open or not', () => {
    const [personal] = typeTree(snapshot, 'whiteboards', OPEN);
    expect(personal?.count).toBe(3);
    expect(personal?.children.find((node) => node.key === 'renovation')?.count).toBe(2);
    const closed = typeTree(snapshot, 'whiteboards', { collapsed: new Set(['personal']) });
    expect(closed[0]).toMatchObject({ count: 3, expanded: false, children: [] });
  });

  it('puts folders before items, each in manual order', () => {
    const [personal] = typeTree(snapshot, 'whiteboards', OPEN);
    expect(personal?.children.map((node) => node.kind)).toEqual(['folder', 'item']);
  });

  it('shows folders without the type when asked', () => {
    expect(keys(typeTree(snapshot, 'whiteboards', { ...OPEN, showEmpty: true }))).toEqual(expect.arrayContaining(['empty', 'photos']));
  });

  it('is empty when nothing is of the type, and skips what the caller leaves out', () => {
    expect(typeTree(snapshot, 'tasks', OPEN)).toEqual([]);
    expect(typeTree(snapshot, 'bases', OPEN).map((node) => node.key)).toEqual(['sheet']);
    expect(typeTree(snapshot, 'bases', { ...OPEN, skip: (item) => item.id === 'sheet' })).toEqual([]);
  });

  it('leaves trashed and hidden items out', () => {
    const gone = treeSnapshot({ a: { type: 'whiteboard', fields: { deleted: '2026-01-01' } }, b: { type: 'whiteboard', fields: { hidden: true } }, c: { type: 'whiteboard' } });
    expect(keys(typeTree(gone, 'whiteboards', OPEN))).toEqual(['c']);
  });

  it('totals the type and names the folders above an item', () => {
    expect(typeTreeTotal(snapshot, 'whiteboards')).toBe(3);
    expect(typeTreeAncestors(snapshot, 'kitchen')).toEqual(['personal', 'renovation']);
  });
});
