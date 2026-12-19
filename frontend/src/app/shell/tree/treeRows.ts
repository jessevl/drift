/**
 * @file treeRows.ts
 * @description Turns the selectors' trees (drive folders, wiki nodes) into the flat rows the Tree component draws, and finds which wiki nodes to open so the current page is visible.
 * Based on planneer@a73f6b2:frontend/src/components/layout/UnifiedSidebar.tsx (the tree row construction)
 *
 * Pure, so the rows can be tested without rendering. Labels are full names; `nameType` lets the row dim the extension.
 * Used by: the Drive and Pages panes.
 */
import { createElement } from 'react';
import { folderHref, hrefOf, itemHref } from '@/items/hrefs';
import { asListed, hidesSubpagesInTree, isPageFolder, pageFileName } from '@/items/pageFolders';
import { baseName } from '@/items/registry';
import { ItemGlyph } from '@/items/ItemGlyph';
import type { Item } from '@/items/types';
import type { WikiNode } from '@/stores/selectors/wiki';
import type { DriveNode } from '@/stores/selectors/tree';
import type { TypeNode } from '@/stores/selectors/typeTree';
import type { TreeRowData } from './treeKeys';

const glyph = (item: Item) => createElement(ItemGlyph, { item, size: 'sm' });

export { folderHref, itemHref };

/** The visible rows of the drive's folder tree. `onToggle` gets the folder and whether it should open. */
export function driveRows(nodes: readonly DriveNode[], currentFolderId: string | null, onToggle: (folder: Item, open: boolean) => void): TreeRowData[] {
  const rows: TreeRowData[] = [];
  for (const node of nodes) {
    rows.push({
      key: node.item.id,
      depth: node.depth,
      label: asListed(node.item).name,
      nameType: isPageFolder(node.item) ? 'page' : node.item.type,
      href: hrefOf(node.item),
      icon: glyph(node.item),
      expanded: node.expandable ? node.expanded : undefined,
      onToggle: () => onToggle(node.item, !node.expanded),
      item: node.item,
      current: node.item.id === currentFolderId,
      // A dragged item can be dropped on the folder; resting on it opens it.
      drop: {
        id: node.item.id,
        name: node.item.name,
        container: { id: node.item.id, type: node.item.type, path: node.item.path, index: node.item.index },
        onHoverOpen: () => onToggle(node.item, true),
      },
    });
    if (node.expanded) rows.push(...driveRows(node.children, currentFolderId, onToggle));
  }
  return rows;
}

export interface TypeRowOptions {
  /** Folders show how many items they hold. */
  folderCounts: boolean;
  /** Extra fields for an item's row (a task list's open count and drop target). */
  forItem?: (item: Item) => Partial<TreeRowData>;
}

/**
 * The visible rows of a type pane's tree (Tasks, Whiteboards, Bases). Folder rows only open and close (folders are browsed
 * in the Drive) and take dropped items; item rows lead to the item.
 */
export function typeRows(nodes: readonly TypeNode[], currentItemId: string | null, onToggle: (folder: Item, open: boolean) => void, options: TypeRowOptions): TreeRowData[] {
  const rows: TreeRowData[] = [];
  for (const node of nodes) {
    if (node.kind === 'folder') {
      rows.push({
        key: node.key,
        depth: node.depth,
        label: node.item.name,
        icon: glyph(node.item),
        // A folder with nothing in it (shown on request) is a leaf.
        ...(node.count > 0 ? { expanded: node.expanded, onToggle: () => onToggle(node.item, !node.expanded) } : {}),
        ...(options.folderCounts && node.count > 0 ? { count: node.count } : {}),
        item: node.item,
        drop: { id: node.item.id, name: node.item.name, container: { id: node.item.id, type: node.item.type, path: node.item.path, index: node.item.index }, onHoverOpen: () => onToggle(node.item, true) },
      });
      rows.push(...typeRows(node.children, currentItemId, onToggle, options));
    } else {
      rows.push({
        key: node.key,
        depth: node.depth,
        label: node.item.name,
        nameType: node.item.type,
        href: itemHref(node.item.id),
        icon: glyph(node.item),
        current: node.item.id === currentItemId,
        item: node.item,
        ...options.forItem?.(node.item),
      });
    }
  }
  return rows;
}

/** The pages a wiki node holds: itself (unless it is a plain folder) and everything below it. */
function pagesIn(node: WikiNode): number {
  return (node.kind === 'group' ? 0 : 1) + node.children.reduce((sum, child) => sum + pagesIn(child), 0);
}

/** Whether the item is the node itself or anywhere below it. */
function holds(node: WikiNode, itemId: string): boolean {
  return node.item.id === itemId || node.folder?.id === itemId || node.children.some((child) => holds(child, itemId));
}

/** The visible rows of the wiki tree. `onToggle` gets the node's key and whether it should open. */
export function wikiRows(
  nodes: readonly WikiNode[],
  expanded: ReadonlySet<string>,
  currentItemId: string | null,
  onToggle: (key: string, open: boolean) => void,
  /** Reorders pages among their siblings; without it the rows are not reorderable. */
  reorder?: (siblingIds: readonly string[], movedId: string, targetId: string, position: 'before' | 'after') => void,
): TreeRowData[] {
  const rows: TreeRowData[] = [];
  const siblingIds = nodes.map((node) => (node.folder ?? node.item).id);
  for (const node of nodes) {
    const ownId = (node.folder ?? node.item).id;
    // A page folder that hides its subpages is a leaf here: the mark says how many there are, and its page lists them.
    const hidden = node.kind === 'pageFolder' && node.children.length > 0 && hidesSubpagesInTree(node.folder);
    const open = !hidden && expanded.has(node.key);
    const isGroup = node.kind === 'group';
    rows.push({
      key: node.key,
      depth: node.depth,
      // A page with subpages is listed as Budget.dpages, a leaf as Budget.dpage.
      label: node.kind === 'pageFolder' ? pageFileName(baseName(node.item), node.children.length > 0) : node.item.name,
      nameType: node.item.type,
      href: isGroup ? folderHref(node.key) : itemHref(node.item.id),
      icon: glyph(node.item),
      expanded: node.children.length > 0 && !hidden ? open : undefined,
      onToggle: () => onToggle(node.key, !open),
      ...(hidden ? { hiddenSubpages: node.children.length } : {}),
      // A plain folder says how many pages it holds, as in the other panes.
      ...(isGroup ? { count: pagesIn(node) } : {}),
      item: node.item,
      // A page with subpages moves with its folder; a folder row takes drops, and so does a plain page (it becomes a page folder).
      dragItem: node.folder ?? node.item,
      ...(node.folder
        ? {
            drop: {
              id: node.folder.id,
              name: node.folder.name,
              container: { id: node.folder.id, type: node.folder.type, path: node.folder.path, index: node.folder.index },
              ...(hidden ? {} : { onHoverOpen: () => onToggle(node.key, true) }),
            },
          }
        : node.kind === 'page'
          ? {
              // A plain page takes pages too: it is promoted to a page folder by the drop.
              drop: {
                id: node.item.id,
                name: node.item.name,
                container: { id: node.item.id, type: node.item.type, path: node.item.path, index: node.item.index },
                promotePage: true,
              },
            }
          : {}),
      // Open inside a hidden page, the nearest page the tree shows is the current one, so the reader is never lost.
      current: currentItemId !== null && (hidden ? holds(node, currentItemId) : node.item.id === currentItemId || node.folder?.id === currentItemId),
      ...(reorder && node.kind !== 'group'
        ? {
            reorder: {
              siblingIds,
              id: ownId,
              onReorder: (movedId: string, targetId: string, position: 'before' | 'after') => reorder(siblingIds, movedId, targetId, position),
              onMove: (direction: 'up' | 'down') => {
                const target = siblingIds[siblingIds.indexOf(ownId) + (direction === 'up' ? -1 : 1)];
                if (target !== undefined) reorder(siblingIds, ownId, target, direction === 'up' ? 'before' : 'after');
              },
            },
          }
        : {}),
    });
    if (open) rows.push(...wikiRows(node.children, expanded, currentItemId, onToggle, reorder));
  }
  return rows;
}

/** The keys of the wiki nodes that must be open for the item to be visible (its ancestors), or [] when it is not in the tree. */
export function wikiAncestorKeys(nodes: readonly WikiNode[], itemId: string, trail: string[] = []): string[] {
  for (const node of nodes) {
    if (node.item.id === itemId || node.folder?.id === itemId) return trail;
    const found = wikiAncestorKeys(node.children, itemId, [...trail, node.key]);
    if (found.length > 0 || node.children.some((child) => child.item.id === itemId || child.folder?.id === itemId)) return found.length > 0 ? found : [...trail, node.key];
  }
  return [];
}
