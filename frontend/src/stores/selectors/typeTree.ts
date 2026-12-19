/**
 * @file typeTree.ts
 * @description The Tasks, Whiteboards and Bases panes' tree: the real folder tree of the drive, trimmed to the folders that hold items of one dedicated view, with those items sitting inside their folders. Each folder carries how many matching items it holds, so a collapsed folder still says what is in it.
 * Why: every pane shows the same tree the Drive does (one mental model, drag and drop that works the same everywhere), only filtered by type. Folders with nothing of the type are left out unless `showEmpty` is on.
 * Used by: the Tasks, Whiteboards and Bases panes.
 */
import { inDedicatedView, isContainerType } from '@/items/registry';
import { isPageFolder } from '@/items/pageFolders';
import type { Item, SortSpec } from '@/items/types';
import { breadcrumbs, childrenOf, type ItemsSnapshot } from './tree';

export type TypeTreeView = 'tasks' | 'whiteboards' | 'bases';

export interface TypeNode {
  /** The item's id; unique within the tree. */
  key: string;
  item: Item;
  kind: 'folder' | 'item';
  depth: number;
  /** For a folder: the matching items in it and below it. 1 for an item. */
  count: number;
  /** Folders are open unless the person closed them. */
  expanded: boolean;
  /** The visible children; empty for a closed folder. */
  children: TypeNode[];
}

export interface TypeTreeOptions {
  /** Ids of the folders the person closed. */
  collapsed: ReadonlySet<string>;
  /** Keep folders that hold no matching item. */
  showEmpty?: boolean;
  /** Items to leave out although they match (the Inbox list, which has its own row). */
  skip?: (item: Item) => boolean;
}

/** Siblings follow the manual order, folders first, as the lists did. */
const MANUAL: SortSpec = { by: 'order', dir: 'asc' };

function build(snapshot: ItemsSnapshot, view: TypeTreeView, parent: string, depth: number, options: TypeTreeOptions): TypeNode[] {
  const nodes: TypeNode[] = [];
  for (const item of childrenOf(snapshot, parent, MANUAL, true)) {
    // A page folder is a page in every interface, not a place to look inside.
    if (isContainerType(item.type) && !isPageFolder(item)) {
      // Count through the closed folder too: its children are built as if open, then dropped from the output.
      const inside = build(snapshot, view, item.id, depth + 1, options);
      const count = inside.reduce((sum, child) => sum + child.count, 0);
      if (count === 0 && !options.showEmpty) continue;
      const expanded = !options.collapsed.has(item.id);
      nodes.push({ key: item.id, item, kind: 'folder', depth, count, expanded, children: expanded ? inside : [] });
    } else if (inDedicatedView(item.type, view) && !options.skip?.(item)) {
      nodes.push({ key: item.id, item, kind: 'item', depth, count: 1, expanded: false, children: [] });
    }
  }
  return nodes;
}

/** The folder tree of a view's items. */
export function typeTree(snapshot: ItemsSnapshot, view: TypeTreeView, options: TypeTreeOptions): TypeNode[] {
  return build(snapshot, view, '', 0, options);
}

/** How many items of the view the tree holds, whatever is open or closed. */
export function typeTreeTotal(snapshot: ItemsSnapshot, view: TypeTreeView, skip?: (item: Item) => boolean): number {
  return typeTree(snapshot, view, { collapsed: new Set(), ...(skip ? { skip } : {}) }).reduce((sum, node) => sum + node.count, 0);
}

/** The ids of the folders above an item, so the pane can open them when the item is the current one. */
export function typeTreeAncestors(snapshot: ItemsSnapshot, itemId: string): string[] {
  return breadcrumbs(snapshot, itemId).map((crumb) => crumb.id);
}
