/**
 * @file items.ts
 * @description Builders for item fixtures: one complete item with defaults, and a tree of items described compactly.
 * Used by: selector, store and sync tests.
 */
import { ITEM_TYPE_SPECS } from '@/generated/itemTypes';
import type { Item, ItemType } from '@/items/types';
import { snapshotOf, type ItemsSnapshot } from '@/stores/selectors/tree';

let counter = 0;

/** A complete item. Only what a test cares about needs to be given. */
export function makeItem(overrides: Partial<Item> & Pick<Item, 'id'>): Item {
  counter += 1;
  const time = `2026-01-01 00:00:${String(counter % 60).padStart(2, '0')}.000Z`;
  return {
    workspace: 'w', created: time, updated: time, createdBy: 'u', updatedBy: 'u', lastEditedBy: '', type: 'page', parent: '', name: `${overrides.id}.dpage`, path: '/',
    order: 0, icon: '', color: '', cover: null, tags: null, excerpt: '', index: '', size: 0, mime: '', currentVersion: '', meta: null, takenAt: '',
    thumbHash: '', thumbs: null, url: '', nativeCount: 0, lazyCount: 0, childCount: 0, deleted: '', hidden: false, system: '', dailyNoteDate: '', viewSettings: null,
    ...overrides,
  };
}


/** A node of a described tree: a type, children for folders, and any item fields. */
export interface TreeSpec {
  type?: ItemType;
  name?: string;
  /** Marks a page folder: the id of the child that is its index. */
  index?: string;
  children?: Record<string, TreeSpec>;
  fields?: Partial<Item>;
}

/**
 * Builds items from a compact description: keys are ids, and a folder lists its children. Names default to the id with the
 * extension of the type; paths and parents follow from the nesting.
 */
export function buildTree(spec: Record<string, TreeSpec>, parent = '', path = '/'): Item[] {
  const items: Item[] = [];
  for (const [id, node] of Object.entries(spec)) {
    const type = node.type ?? (node.children ? 'folder' : 'page');
    const name = node.name ?? `${id}${ITEM_TYPE_SPECS[type].extension ?? ''}`;
    items.push(makeItem({ id, type, name, parent, path, index: node.index ?? '', ...node.fields }));
    if (node.children) items.push(...buildTree(node.children, id, `${path}${id}/`));
  }
  return items;
}

/** A snapshot of a described tree. */
export function treeSnapshot(spec: Record<string, TreeSpec>): ItemsSnapshot {
  return snapshotOf(buildTree(spec));
}
