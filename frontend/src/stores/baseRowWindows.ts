/**
 * @file baseRowWindows.ts
 * @description How much of a large base the open windows keep in memory: a window that pages on keeps at most `WINDOW_MAX_ROWS` rows (the far pages behind the scroll go, and its start moves so every row keeps its line), and a window no view shows any more is dropped once more than `IDLE_WINDOWS` such windows wait.
 * Used by: the base row store (`baseRowsStore.ts`) and the hook the views read rows through (`useBaseRows.ts`).
 *
 * Dropping rows from the front only works for a view that draws a window from its `start` (the grid on a desktop, flat
 * rows ungrouped or grouped by the server with its group counts, or a tree the server reads depth-first): trees and
 * groups laid out from the loaded rows, embeds
 * and the other view types lay out the rows they hold from the first, so a window keeps every page it loaded while any
 * view that shows it cannot draw from its start.
 */
import type { TreePage } from '@/api/baseRowsApi';
import type { BaseDoc, BaseRow } from '@/items/bases/types';
import type { WindowRequest } from './baseRowsStore';

/** How a row of a window read in tree order sits in the tree (from the server's `TreePage`). */
export interface WindowTreeRow {
  depth: number;
  hasChildren: boolean;
}

/** Rows a window keeps while it pages on (ten pages of 200). */
export const WINDOW_MAX_ROWS = 2000;

/** Windows no view shows that are kept, most recently left first, for a quick return (a filter toggled off again). */
export const IDLE_WINDOWS = 2;

/** Whether the view still draws rows from a window's start: a grid without parent-child rows, ungrouped or grouped by the server (the request carries its groups), or whose tree the server lays out (`serverTree`). */
export function flatGrid(doc: BaseDoc | undefined, request: Pick<WindowRequest, 'viewId' | 'groupBy'>, rows: readonly BaseRow[], serverTree = false): boolean {
  const view = doc && request.viewId ? doc.views[request.viewId] : undefined;
  if (!view || view.type !== 'grid' || view.groups.length !== (request.groupBy?.length ?? 0)) return false;
  return serverTree || !rows.some((r) => r.parentRow !== '');
}

/**
 * The tree places of a window's rows after a page: the page's rows (aligned with `tree`) join `previous`, and only the
 * rows the window still holds (`kept`) stay. Null when the page did not come in tree order.
 */
export function withTreePage(previous: Readonly<Record<string, WindowTreeRow>> | null | undefined, page: readonly BaseRow[], tree: TreePage | null, kept: readonly BaseRow[]): Record<string, WindowTreeRow> | null {
  if (!tree) return null;
  const all: Record<string, WindowTreeRow> = { ...(previous ?? {}) };
  page.forEach((r, i) => {
    all[r.id] = { depth: tree.depth[i] ?? 0, hasChildren: tree.hasChildren[i] ?? false };
  });
  const out: Record<string, WindowTreeRow> = {};
  for (const r of kept) {
    const place = all[r.id];
    if (place) out[r.id] = place;
  }
  return out;
}

/** The rows and start of a window after a page is appended: at most `max` rows, the oldest dropped from the front. */
export function appendPage(rows: readonly BaseRow[], start: number, page: readonly BaseRow[], dropAllowed: boolean, max = WINDOW_MAX_ROWS): { rows: BaseRow[]; start: number } {
  const all = [...rows, ...page];
  if (!dropAllowed || all.length <= max) return { rows: all, start };
  const drop = all.length - max;
  return { rows: all.slice(drop), start: start + drop };
}

/** Counts the views that show each window of each base (and those that cannot draw it from its start), and remembers the windows no view shows, oldest first. */
export class WindowHolders {
  private held = new Map<string, number>();
  private keepers = new Map<string, number>();
  private idle: string[] = [];

  private static id(base: string, key: string): string {
    return `${base}\u0000${key}`;
  }

  /** A view starts showing a window; `dropsBehind` says it draws the window from its start, so far rows may go. */
  hold(base: string, key: string, dropsBehind: boolean): void {
    const id = WindowHolders.id(base, key);
    this.held.set(id, (this.held.get(id) ?? 0) + 1);
    if (!dropsBehind) this.keepers.set(id, (this.keepers.get(id) ?? 0) + 1);
    this.idle = this.idle.filter((x) => x !== id);
  }

  /** Whether every view that shows a window draws it from its start (and at least one does). */
  dropsBehind(base: string, key: string): boolean {
    const id = WindowHolders.id(base, key);
    return (this.held.get(id) ?? 0) > 0 && (this.keepers.get(id) ?? 0) === 0;
  }

  /** A view stops showing a window. Returns the window keys of that base to drop now (idle beyond `IDLE_WINDOWS`). */
  release(base: string, key: string, dropsBehind: boolean): string[] {
    const id = WindowHolders.id(base, key);
    if (!dropsBehind) {
      const keepers = (this.keepers.get(id) ?? 1) - 1;
      if (keepers > 0) this.keepers.set(id, keepers);
      else this.keepers.delete(id);
    }
    const left = (this.held.get(id) ?? 1) - 1;
    if (left > 0) {
      this.held.set(id, left);
      return [];
    }
    this.held.delete(id);
    this.idle = [...this.idle.filter((x) => x !== id), id];
    const prefix = `${base}\u0000`;
    const mine = this.idle.filter((x) => x.startsWith(prefix));
    const evict = mine.slice(0, Math.max(0, mine.length - IDLE_WINDOWS));
    this.idle = this.idle.filter((x) => !evict.includes(x));
    return evict.map((x) => x.slice(prefix.length));
  }

  /** Forgets every window (the store was reset). */
  clear(): void {
    this.held.clear();
    this.keepers.clear();
    this.idle = [];
  }

  /** Forgets a closed base. */
  forget(base: string): void {
    const prefix = `${base}\u0000`;
    this.idle = this.idle.filter((x) => !x.startsWith(prefix));
    for (const map of [this.held, this.keepers]) for (const id of [...map.keys()]) if (id.startsWith(prefix)) map.delete(id);
  }
}
