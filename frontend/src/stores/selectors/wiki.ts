/**
 * @file wiki.ts
 * @description The Pages view's tree. Every page appears; a page folder collapses into one node with its index page's title and
 * icon whose children are the folder's other pages; plain folders that contain pages become group nodes; folders without pages are left out.
 * Based on planneer@a73f6b2:frontend/src/lib/pageUtils.ts (buildPageTree)
 *
 * System folders (Pages, Journal) are plain folders here, so they appear as groups; the shell decides whether to show them.
 * Used by: the Pages pane of the shell.
 */
import { inDedicatedView, isContainerType } from '@/items/registry';
import { itemComparator } from '@/items/sort';
import type { Item, SortSpec } from '@/items/types';
import { indexOf } from './pageFolders';
import { childrenOf, type ItemsSnapshot } from './tree';

export type WikiNodeKind = 'page' | 'pageFolder' | 'group';

export interface WikiNode {
  kind: WikiNodeKind;
  /** Unique within the tree: the page's id, or the folder's id for a page folder and a group. */
  key: string;
  /** What the node shows and opens: the page, or the index page of a page folder, or the group's folder. */
  item: Item;
  /** For a page folder or a group: the folder. */
  folder?: Item;
  depth: number;
  children: WikiNode[];
}

/** Siblings follow the manual order, then the name. */
const WIKI_ORDER: SortSpec = { by: 'order', dir: 'asc' };

function wikiChildren(snapshot: ItemsSnapshot, parent: string, depth: number, skipId: string): WikiNode[] {
  const nodes: WikiNode[] = [];
  const siblings = childrenOf(snapshot, parent, WIKI_ORDER, false);

  for (const item of siblings) {
    if (item.id === skipId) continue; // the index page is the folder's node, not its child

    if (isContainerType(item.type)) {
      const index = indexOf(snapshot, item);
      const children = wikiChildren(snapshot, item.id, depth + 1, index?.id ?? '');
      if (index) {
        nodes.push({ kind: 'pageFolder', key: item.id, item: index, folder: item, depth, children });
      } else if (children.length > 0) {
        nodes.push({ kind: 'group', key: item.id, item, folder: item, depth, children });
      }
    } else if (inDedicatedView(item.type, 'pages')) {
      nodes.push({ kind: 'page', key: item.id, item, depth, children: [] });
    }
  }
  return nodes;
}

/** The wiki tree of the synced items. */
export function wikiTree(snapshot: ItemsSnapshot): WikiNode[] {
  return wikiChildren(snapshot, '', 0, '');
}

function lift(nodes: WikiNode[], by: number): WikiNode[] {
  return nodes.map((node) => ({ ...node, depth: node.depth - by, children: lift(node.children, by) }));
}

/**
 * Replaces the top-level group nodes of the named system folders (for example `pages`) by their children, so the pages
 * the user creates are listed at the top of the tree instead of inside a "Pages" group.
 */
export function hoistSystemGroups(nodes: readonly WikiNode[], systems: readonly string[]): WikiNode[] {
  const hoisted = nodes.flatMap((node) => (node.kind === 'group' && node.folder && systems.includes(node.folder.system) ? lift(node.children, 1) : [node]));
  return hoisted.sort((a, b) => itemComparator(WIKI_ORDER, false)(a.folder ?? a.item, b.folder ?? b.item));
}
