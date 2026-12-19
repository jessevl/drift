/**
 * @file tree.ts
 * @description Pure selectors over the synced items: the child index, children of a folder in a given sort, breadcrumbs, the
 * drive's folder tree and lookup by path.
 * Ported from planneer@a73f6b2:frontend/src/lib/treeUtils.ts (and based on frontend/src/types/tree.ts)
 *
 * Every selector takes an `ItemsSnapshot` (the store's `byId` and child index) and returns plain data, so each is easy to
 * test and to memoize. Items that are in the trash or hidden are never part of a result. What a type is comes from the
 * registry, not from comparing `type` here.
 * Used by: the items store, the drive store, the wiki and list selectors, the shell's panes.
 */
import { isContainerType } from '@/items/registry';
import { isPageFolder } from '@/items/pageFolders';
import { DEFAULT_SORT, itemComparator } from '@/items/sort';
import type { Breadcrumb, Item, SortSpec } from '@/items/types';

/** Key of the workspace root in the child index (the root's own id is ''). */
export const ROOT_KEY = 'ROOT';

/** Whether a parent value means "the workspace root". The server never sends null; the check keeps callers honest. */
export function isRootLevel(parent: string | null | undefined): boolean {
  return parent === null || parent === undefined || parent === '';
}

/** What the selectors read: the items by id and the ids of each parent's children. */
export interface ItemsSnapshot {
  byId: Readonly<Record<string, Item>>;
  /** Parent id (`ROOT_KEY` for the workspace root) to the ids of its children, in no particular order. */
  childIds: Readonly<Record<string, readonly string[]>>;
}

/** The key under which a parent's children are indexed. */
export function childKey(parent: string | null | undefined): string {
  return isRootLevel(parent) ? ROOT_KEY : (parent as string);
}

/** Builds the child index of a set of items. */
export function buildChildIndex(byId: Readonly<Record<string, Item>>): Record<string, string[]> {
  const index: Record<string, string[]> = {};
  for (const item of Object.values(byId)) {
    const key = childKey(item.parent);
    (index[key] ??= []).push(item.id);
  }
  return index;
}

/** A snapshot of the given items (for tests, and for callers that hold a plain list). */
export function snapshotOf(items: readonly Item[]): ItemsSnapshot {
  const byId = Object.fromEntries(items.map((item) => [item.id, item]));
  return { byId, childIds: buildChildIndex(byId) };
}

/** Whether an item takes part in listings and trees at all. */
/** The synced items plus folders this device knows only from opening them (folders with only files), synced rows winning. Their children stay the synced ones. */
export function withVisited(snapshot: ItemsSnapshot, visited: Readonly<Record<string, Item>>): ItemsSnapshot {
  return Object.keys(visited).length === 0 ? snapshot : { byId: { ...visited, ...snapshot.byId }, childIds: snapshot.childIds };
}

export function isVisible(item: Item): boolean {
  return !item.deleted && !item.hidden;
}

/** The visible children of a folder (or of the workspace root, for '' or null), in the given sort. Synced children only. */
export function childrenOf(snapshot: ItemsSnapshot, parentId: string | null, sort: SortSpec = DEFAULT_SORT, foldersFirst = true): Item[] {
  const children: Item[] = [];
  for (const id of snapshot.childIds[childKey(parentId)] ?? []) {
    const item = snapshot.byId[id];
    if (item && isVisible(item)) children.push(item);
  }
  return children.sort(itemComparator(sort, foldersFirst));
}

/** The ancestors of an item from the workspace root down to its parent. Stops where an ancestor is not synced. */
export function breadcrumbs(snapshot: ItemsSnapshot, id: string): Breadcrumb[] {
  const trail: Breadcrumb[] = [];
  const seen = new Set<string>([id]);
  let current = snapshot.byId[id];

  while (current && !isRootLevel(current.parent) && !seen.has(current.parent)) {
    const parent = snapshot.byId[current.parent];
    if (!parent) break;
    seen.add(parent.id);
    trail.unshift({ id: parent.id, name: parent.name, type: parent.type, icon: parent.icon, color: parent.color });
    current = parent;
  }
  return trail;
}

/** A folder in the drive's folder tree. */
export interface DriveNode {
  item: Item;
  depth: number;
  expanded: boolean;
  /** Whether the node can be opened: it has synced subfolders, or children this device has not loaded. */
  expandable: boolean;
  /** Direct children that are files or folders without native items; they load when the folder is opened. */
  hasLazyChildren: boolean;
  /** The synced subfolders; empty unless the node is expanded. */
  children: DriveNode[];
}

/** Loads the folders of a folder that are not synced (from the drive store's listing). */
export type LazyFolders = (folderId: string) => readonly Item[];

function driveNodes(snapshot: ItemsSnapshot, parent: string, expanded: ReadonlySet<string>, depth: number, lazyFolders: LazyFolders | undefined): DriveNode[] {
  // A page folder (.dpages) is a file in the drive, so the tree never shows it.
  const isTreeFolder = (item: Item): boolean => isContainerType(item.type) && !isPageFolder(item);
  const synced = childrenOf(snapshot, parent).filter(isTreeFolder);
  const extra = (lazyFolders?.(parent) ?? []).filter((item) => isTreeFolder(item) && !snapshot.byId[item.id] && isVisible(item));
  const compare = itemComparator(DEFAULT_SORT);

  return [...synced, ...extra]
    .sort(compare)
    .map((item) => {
      const isExpanded = expanded.has(item.id);
      const hasLazyChildren = item.lazyCount > 0;
      const loadedSubfolders = (lazyFolders?.(item.id) ?? []).some((child) => isTreeFolder(child) && isVisible(child));
      const subfolders = (snapshot.childIds[item.id] ?? []).some((id) => {
        const child = snapshot.byId[id];
        return child !== undefined && isVisible(child) && isTreeFolder(child);
      });
      return {
        item,
        depth,
        expanded: isExpanded,
        expandable: subfolders || loadedSubfolders || hasLazyChildren,
        hasLazyChildren,
        children: isExpanded ? driveNodes(snapshot, item.id, expanded, depth + 1, lazyFolders) : [],
      };
    });
}

/**
 * The drive's folder tree: the synced folders, with the children of expanded ones. A folder that has files or unsynced
 * folders (`lazyCount`) is expandable even though they are not in the snapshot; its listing loads them. Pass
 * `lazyFolders` (the unsynced folders a listing has loaded) to show them in the tree too.
 */
export function driveTree(snapshot: ItemsSnapshot, expandedIds: ReadonlySet<string>, lazyFolders?: LazyFolders): DriveNode[] {
  return driveNodes(snapshot, '', expandedIds, 0, lazyFolders);
}

/**
 * Finds a synced item by its path of names from the workspace root (`/Projects/Plan.dpage`). Names are matched without
 * regard to case, as the server enforces uniqueness. Returns undefined when a step is missing or not synced.
 */
export function itemByPath(snapshot: ItemsSnapshot, path: string): Item | undefined {
  const names = path.split('/').filter((part) => part !== '');
  if (names.length === 0) return undefined;

  let parent = '';
  let found: Item | undefined;
  for (const name of names) {
    const wanted = name.toLowerCase();
    found = childrenOf(snapshot, parent).find((item) => item.name.toLowerCase() === wanted);
    if (!found) return undefined;
    parent = found.id;
  }
  return found;
}
