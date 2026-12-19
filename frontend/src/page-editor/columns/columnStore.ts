/**
 * @file columnStore.ts
 * @description The column layout of a page open in the page editor. The page stays one flat list of block wrappers; the stored
 * `__rowLayout` (editor/columns/rowLayout, the model) says which of them sit in which column, and this store keeps
 * it in step with the edits:
 * - after each change of the blocks (`track`), one new block joins the column of the block before it (Enter, "+", a duplicate), a
 *   block replaced by one other keeps its place, and a removed block leaves its column (an empty column collapses, a group of one
 *   column dissolves);
 * - a drop beside a block makes or grows a group, a drop into a column stacks the blocks there, a drop elsewhere takes them out, the
 *   resize handles set the widths, and the slash menu's "Columns" makes two paragraphs side by side; a moved block
 *   goes to the index of its target or the one after it, as one Undo step.
 * The layout itself is not in the editor's history. Every change is written to the page's stored keys that are not blocks
 * (the adapter's sidecar) through the sink PageSurface binds (useColumns), which also has it saved.
 *
 * For drawing, the store tells each block where it goes (`placement`: its group, column and place in the column; the first block of
 * a group in the page also draws the group) and owns one element per column, into which the blocks of that column are drawn
 * (ColumnPlacement). Subscriptions are per block, so a change redraws only the blocks it moved.
 * Used by: useColumns, ColumnPlacement (render), columnDrag (the block drag), the "Columns" slash entry, PageSurface.
 */
import { Editor, Transforms, type Descendant, type Operation } from 'slate';
import { HistoryEditor } from 'slate-history';
import {
  EMPTY_META,
  copyMeta,
  inSameGroup,
  insertIntoColumn,
  placeBeside,
  removeBlockFromGroup,
  trackBlockIds,
  withColumnWidths,
  type ColumnsMetadata,
} from '@/editor/columns/rowLayout';
import { isBlockElement } from '../types';

/** A group as its first block draws it: its columns (indexes in use) and their widths. */
export interface GroupView {
  groupId: string;
  columns: readonly number[];
  widths: readonly number[];
  columnCount: number;
}

/** Where a block in a column is drawn. `group` is set on the group's first block in the page, which draws the group. */
export interface Placement {
  groupId: string;
  columnIndex: number;
  orderInColumn: number;
  group: GroupView | null;
}

/** Blocks dropped together: a block and, for a toggle, the blocks of its body (toggleUnits), by id. */
export interface DropUnit {
  head: string;
  body: readonly string[];
}

/** Writes the layout to the page's stored keys; `save` when the change is the layout's own (not one an edit of the blocks made). */
export type LayoutSink = (meta: ColumnsMetadata, save: boolean) => void;

const isEmpty = (meta: ColumnsMetadata) => Object.keys(meta.blocks).length === 0;

/** Operations that add, remove or move top-level blocks, or change one (a block's id or type). */
function changesBlocks(op: Operation): boolean {
  if (op.type === 'set_selection' || op.type === 'insert_text' || op.type === 'remove_text') return false;
  return op.path.length === 1;
}

const samePlacement = (a: Placement | undefined, b: Placement | undefined) =>
  a === b || (!!a && !!b && a.groupId === b.groupId && a.columnIndex === b.columnIndex && a.orderInColumn === b.orderInColumn && a.group === b.group);

export class ColumnStore {
  private meta: ColumnsMetadata = EMPTY_META;
  private placements = new Map<string, Placement>();
  private groupViews = new Map<string, GroupView>();
  private readonly listeners = new Map<string, Set<() => void>>();
  private readonly columnEls = new Map<string, HTMLElement>();
  private prevIds = new Set<string>();
  private skipJoin = false;
  /** The placements are read from the document on first use (the editor's children are set when the page first draws). */
  private stale = true;
  private sink: LayoutSink | null = null;

  constructor(private readonly editor: Editor) {}

  bind(sink: LayoutSink | null): void {
    this.sink = sink;
  }

  /**
   * The layout to follow (the page's stored one, or one from another device); not saved back. `nodes`: the document it goes with,
   * when the editor does not hold it yet (the page opening: Slate takes its first value when it first draws).
   */
  load(meta: ColumnsMetadata, nodes?: readonly Descendant[]): void {
    this.meta = meta;
    this.prevIds = new Set(this.ids(nodes));
    this.skipJoin = false;
    if (nodes) this.stale = true;
    else this.refresh();
  }

  layout(): ColumnsMetadata {
    return this.meta;
  }

  /** Whether the block sits in a column (the slash menu leaves "Columns" out there). */
  inColumn(blockId: string): boolean {
    return !!this.meta.blocks[blockId];
  }

  /** The next block added does not join a column (a line put under the last block of the page). */
  skipNextAutoJoin(): void {
    this.skipJoin = true;
  }

  // === Following the blocks ===

  /** After a change of the document: follows added and removed blocks, unless the change came from another device (`remote`). */
  track(remote: boolean): void {
    if (!this.editor.operations.some(changesBlocks)) return;
    if (isEmpty(this.meta)) {
      this.skipJoin = false;
      return;
    }
    const ids = this.ids();
    let next = this.meta;
    if (!remote) {
      const index = new Map(ids.map((id, i) => [id, i]));
      next = trackBlockIds(this.meta, this.prevIds, ids, (id) => ids[(index.get(id) ?? 0) - 1], this.skipJoin);
    }
    this.skipJoin = false;
    this.prevIds = new Set(ids);
    // Refreshed either way: a move can change which block of a group comes first in the page (the one that draws it).
    if (next !== this.meta) this.commit(next, false);
    else this.refresh();
  }

  // === Changes of the layout (drops, resize, the slash entry) ===

  /**
   * Blocks dropped beside `targetId`: each unit's head becomes a column of its own there (useColumnLayout `onNewColumn`), and a
   * toggle's body goes into the toggle's column under it, following it in the page.
   */
  newColumn(units: readonly DropUnit[], targetId: string, side: 'left' | 'right'): void {
    let meta = this.meta;
    this.oneStep(() => {
      for (const { head, body } of units) {
        if (inSameGroup(meta, head, targetId)) continue;
        const target = this.index(targetId);
        if (target >= 0) this.moveTo(head, side === 'left' ? target : target + 1);
        const next = copyMeta(meta);
        if (placeBeside(next, head, targetId, side)) meta = next;
        const entry = meta.blocks[head];
        let last = head;
        for (const id of body) {
          if (entry) insertIntoColumn(meta, id, entry.groupId, entry.columnIndex, { afterBlockId: last });
          this.moveAfter(id, last);
          last = id;
        }
      }
    });
    this.commit(meta, true);
  }

  /**
   * Blocks dropped into a column above or below `targetId`, keeping their order (useColumnLayout `onColumnInsert`): the first goes
   * to the index of its target or the one after it, each next one right after the one before it.
   */
  insertInto(ids: readonly string[], targetId: string, groupId: string, columnIndex: number, position: 'above' | 'below'): void {
    const meta = copyMeta(this.meta);
    this.oneStep(() => {
      let last: string | undefined;
      for (const id of ids) {
        if (last) {
          insertIntoColumn(meta, id, groupId, columnIndex, { afterBlockId: last });
          this.moveAfter(id, last);
        } else {
          insertIntoColumn(meta, id, groupId, columnIndex, position === 'above' ? { beforeBlockId: targetId } : { afterBlockId: targetId });
          // The block moves in the page to sit inside the group's range.
          const target = this.index(targetId);
          if (target >= 0) this.moveTo(id, position === 'above' ? target : target + 1);
        }
        last = id;
      }
    });
    this.commit(meta, true);
  }

  /**
   * Blocks dragged out of their columns (after the drag moved them, so any move here joins its Undo step). `preferBefore` (the
   * pointer was above the group): they go before the group's first block left, in their order (useColumnLayout `onRemoveFromColumn`).
   */
  removeFrom(ids: readonly string[], preferBefore: boolean): void {
    const groupId = ids[0] ? this.meta.blocks[ids[0]]?.groupId : undefined;
    let before: number | null = null;
    if (preferBefore && groupId) {
      const rest = this.ids().flatMap((id, i) => (this.meta.blocks[id]?.groupId === groupId && !ids.includes(id) ? [i] : []));
      if (rest.length > 0) before = Math.min(...rest);
    }
    const meta = copyMeta(this.meta);
    for (const id of ids) removeBlockFromGroup(meta, id);
    const at = before;
    if (at !== null) this.oneStep(() => ids.forEach((id, i) => this.moveTo(id, Math.min(at + i, this.editor.children.length - 1))), true);
    this.commit(meta, true);
  }

  /** New widths while a handle is dragged; `done` when it is let go (then the page is saved). */
  resize(groupId: string, widths: number[]): void {
    const next = withColumnWidths(this.meta, groupId, widths);
    if (next !== this.meta) this.commit(next, false);
  }

  resizeDone(): void {
    this.sink?.(this.meta, true);
  }

  /** A new group of two blocks the caller has put in the page (the slash entry): `left` and `right` side by side, halves. */
  pairUp(left: string, right: string): void {
    const meta = copyMeta(this.meta);
    placeBeside(meta, right, left, 'right');
    this.prevIds = new Set(this.ids());
    this.commit(meta, true);
  }

  // === Drawing ===

  /** Where block `blockId` is drawn, or undefined when it is not in a column. Stable while it does not change. */
  placement(blockId: string): Placement | undefined {
    if (this.stale) this.refresh();
    return this.placements.get(blockId);
  }

  subscribe(blockId: string, listener: () => void): () => void {
    let set = this.listeners.get(blockId);
    if (!set) this.listeners.set(blockId, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(blockId);
    };
  }

  /** The element the blocks of a column are drawn into; the group's first block puts it in the group it draws. */
  columnElement(groupId: string, columnIndex: number): HTMLElement {
    const key = `${groupId}:${columnIndex}`;
    let element = this.columnEls.get(key);
    if (!element) {
      element = document.createElement('div');
      // Its blocks are the column's own flex items (ordered by their place in the column).
      element.style.display = 'contents';
      this.columnEls.set(key, element);
    }
    return element;
  }

  // === Internals ===

  private ids(nodes: readonly Descendant[] = this.editor.children): string[] {
    return nodes.flatMap((node) => (isBlockElement(node) ? [node.blockId] : []));
  }

  private index(blockId: string): number {
    return this.editor.children.findIndex((node) => isBlockElement(node) && node.blockId === blockId);
  }

  /** Yoopta's `moveBlock(id, to)`: the block ends at index `to`; nothing happens when no block is at `to` yet. */
  private moveTo(blockId: string, to: number): void {
    const from = this.index(blockId);
    if (from < 0 || from === to || to < 0 || to >= this.editor.children.length) return;
    Transforms.moveNodes(this.editor, { at: [from], to: [to] });
  }

  /** Puts the block right after `anchorId` in the page. */
  private moveAfter(blockId: string, anchorId: string): void {
    const from = this.index(blockId);
    const anchor = this.index(anchorId);
    if (from < 0 || anchor < 0) return;
    this.moveTo(blockId, from < anchor ? anchor : anchor + 1);
  }

  /** The moves of one change as one Undo step (as the block chrome's moves, ui/blockOps `asOneStep`); `merge` joins the step before. */
  private oneStep(change: () => void, merge = false): void {
    const run = () => Editor.withoutNormalizing(this.editor, change);
    if (!HistoryEditor.isHistoryEditor(this.editor)) run();
    else if (merge) HistoryEditor.withMerging(this.editor, run);
    else HistoryEditor.withNewBatch(this.editor, run);
  }

  private commit(next: ColumnsMetadata, save: boolean): void {
    if (isEmpty(this.meta) && !isEmpty(next)) this.prevIds = new Set(this.ids());
    this.meta = next;
    this.sink?.(next, save);
    this.refresh();
  }

  /** Reads where each block goes and tells the blocks whose place changed. */
  private refresh(): void {
    this.stale = false;
    const before = this.placements;
    const placements = new Map<string, Placement>();
    const views = new Map<string, GroupView>();
    const { meta } = this;
    if (!isEmpty(meta)) {
      // The columns of every group in one pass over the layout (a long page has many groups).
      const columnsOf = new Map<string, Set<number>>();
      for (const entry of Object.values(meta.blocks)) {
        const set = columnsOf.get(entry.groupId) ?? new Set<number>();
        set.add(entry.columnIndex);
        columnsOf.set(entry.groupId, set);
      }
      for (const id of this.ids()) {
        const entry = meta.blocks[id];
        const group = entry ? meta.groups[entry.groupId] : undefined;
        if (!entry || !group) continue;
        let view: GroupView | null = null;
        if (!views.has(entry.groupId)) {
          view = this.groupView(entry.groupId, [...(columnsOf.get(entry.groupId) ?? [])].sort((a, b) => a - b));
          views.set(entry.groupId, view);
        }
        const placement: Placement = { groupId: entry.groupId, columnIndex: entry.columnIndex, orderInColumn: entry.orderInColumn, group: view };
        const old = before.get(id);
        placements.set(id, old && samePlacement(old, placement) ? old : placement);
      }
    }
    this.placements = placements;
    this.groupViews = views;
    for (const key of this.columnEls.keys()) if (!views.has(key.slice(0, key.lastIndexOf(':')))) this.columnEls.delete(key);
    const changed = new Set<string>();
    for (const [id, placement] of placements) if (before.get(id) !== placement) changed.add(id);
    for (const id of before.keys()) if (!placements.has(id)) changed.add(id);
    for (const id of changed) this.listeners.get(id)?.forEach((listener) => listener());
  }

  /** The group's view, the one drawn before when its columns and widths are the same. */
  private groupView(groupId: string, columns: number[]): GroupView {
    const group = this.meta.groups[groupId];
    const old = this.groupViews.get(groupId);
    if (old && group && old.widths === group.columnWidths && old.columnCount === group.columnCount && old.columns.join() === columns.join()) return old;
    return { groupId, columns, widths: group?.columnWidths ?? [], columnCount: group?.columnCount ?? columns.length };
  }
}

const stores = new WeakMap<Editor, ColumnStore>();

/** The column layout of an editor (made on first use; empty until the page loads one). */
export function columnsOf(editor: Editor): ColumnStore {
  let store = stores.get(editor);
  if (!store) {
    store = new ColumnStore(editor);
    stores.set(editor, store);
  }
  return store;
}
