/**
 * @file treeModel.ts
 * @description Parent-child rows as a tree: reorders the rows of a view so each row's children follow it (siblings keep the view's order), hides the children of collapsed rows, and reports each row's depth and whether it has children. A row whose parent is not in the list (filtered out, or not loaded yet) counts as top level; nesting stops at the depth limit. A base read in windows gets its tree from the server instead (`windowTree`): the rows come depth-first without the collapsed subtrees, with their depths, so every line of the tree is known and the grid jumps anywhere.
 * Used by: the base view (the grid), the timeline.
 */
import type { BaseRow } from '@/items/bases/types';
import type { WindowTreeRow } from '@/stores/baseRowWindows';

export interface TreeInfo {
  depth: number;
  hasChildren: boolean;
  collapsed: boolean;
}

export interface Tree {
  /** The visible rows in tree order. */
  rows: BaseRow[];
  info: Map<string, TreeInfo>;
}

/** The deepest nesting the grid draws (default 5). */
export const MAX_TREE_DEPTH = 5;

/** Whether any row of the list is a child of another row in it. */
export function hasSubRows(rows: readonly BaseRow[]): boolean {
  const ids = new Set(rows.map((r) => r.id));
  return rows.some((r) => r.parentRow !== '' && ids.has(r.parentRow));
}

export function buildTree(rows: readonly BaseRow[], collapsed: ReadonlySet<string>): Tree {
  const ids = new Set(rows.map((r) => r.id));
  const children = new Map<string, BaseRow[]>();
  const top: BaseRow[] = [];
  for (const r of rows) {
    if (r.parentRow !== '' && ids.has(r.parentRow) && r.parentRow !== r.id) {
      const list = children.get(r.parentRow) ?? [];
      list.push(r);
      children.set(r.parentRow, list);
    } else top.push(r);
  }
  const out: BaseRow[] = [];
  const info = new Map<string, TreeInfo>();
  const seen = new Set<string>();
  const visit = (row: BaseRow, depth: number): void => {
    if (seen.has(row.id)) return; // a cycle of parents would loop
    seen.add(row.id);
    const kids = children.get(row.id) ?? [];
    const isCollapsed = collapsed.has(row.id);
    info.set(row.id, { depth, hasChildren: kids.length > 0, collapsed: isCollapsed });
    out.push(row);
    if (isCollapsed) return;
    for (const kid of kids) visit(kid, Math.min(depth + 1, MAX_TREE_DEPTH));
  };
  for (const r of top) visit(r, 0);
  // Rows caught in a cycle of parents are not reachable from the top: show them flat rather than lose them.
  for (const r of rows) if (!seen.has(r.id) && !collapsedAncestor(r, rows, collapsed)) visit(r, 0);
  return { rows: out, info };
}

function collapsedAncestor(row: BaseRow, rows: readonly BaseRow[], collapsed: ReadonlySet<string>): boolean {
  const byId = new Map(rows.map((r) => [r.id, r]));
  let cur = byId.get(row.parentRow);
  for (let i = 0; cur && i < MAX_TREE_DEPTH + 2; i++) {
    if (collapsed.has(cur.id)) return true;
    cur = byId.get(cur.parentRow);
  }
  return false;
}

/** The tree of a window the server read in tree order: the rows stay in their order (the server left out the collapsed subtrees) and carry the server's depths. */
export function windowTree(rows: readonly BaseRow[], places: Readonly<Record<string, WindowTreeRow>>, collapsed: ReadonlySet<string>): Tree {
  const info = new Map<string, TreeInfo>();
  for (const r of rows) {
    const place = places[r.id];
    info.set(r.id, { depth: Math.min(place?.depth ?? 0, MAX_TREE_DEPTH), hasChildren: place?.hasChildren ?? false, collapsed: collapsed.has(r.id) });
  }
  return { rows: [...rows], info };
}
