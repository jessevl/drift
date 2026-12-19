/**
 * @file columnDrag.ts
 * @description The page's DOM read with columns in it, for the block chrome (ui/): the blocks in the page's order wherever they are
 * drawn, the rows of the page (a block, or a whole group), the block under the pointer (the column under it first), and a block drag's
 * column drops (the detection is editor/columns/columnDrop): beside a
 * block makes or grows a group (refused past MAX_COLUMNS, the mark then red), above or below a block in a column puts the dragged
 * blocks there, and blocks dragged out of their group's box to a gap between blocks leave their columns (before the group when let
 * go above it).
 * Used by: ui/useMarginSelect (blockElements), ui/BlockHandles (blockUnder), ui/useBlockDrag (rows, targets and drops).
 */
import type { Editor } from 'slate';
import { ReactEditor } from 'slate-react';
import { findDropTarget, isAtColumnLimit, type DropPending, type IndicatorState } from '@/editor/columns/columnDrop';
import { isBlockElement } from '../types';
import type { BlockRun } from '../ui/blockOps';
import { unitsOf } from '../ui/toggleUnits';
import { columnsOf } from './columnStore';

const GROUP = 'data-column-group-container';
const idOf = (el: HTMLElement) => el.dataset.yooptaBlockId ?? null;

/** A row of the page, top to bottom: a block, or a group of columns; `first` is the lowest index in the page of its blocks not left out. */
export interface PageRow {
  element: HTMLElement;
  first: number;
}

/** A drop into the columns, and the mark that shows it. */
export interface ColumnTarget {
  drop: DropPending;
  mark: IndicatorState;
}

const hasGroups = (page: HTMLElement) => page.querySelector(`:scope > [${GROUP}]`) !== null;

/** The page's block elements in the page's order (a block in a column is drawn inside its group, not among the page's children). */
export function blockElements(page: HTMLElement, editor?: Editor): HTMLElement[] {
  if (editor && hasGroups(page)) {
    return editor.children.flatMap((node) => {
      try {
        return isBlockElement(node) ? [ReactEditor.toDOMNode(editor as ReactEditor, node)] : [];
      } catch {
        return [];
      }
    });
  }
  return Array.from(page.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.hasAttribute('data-yoopta-block-id'));
}

/** The page's rows, top to bottom, leaving out the blocks of `skip` (ids); a group whose blocks are all left out is left out. */
export function pageRows(editor: Editor, page: HTMLElement, skip: ReadonlySet<string> = new Set()): PageRow[] {
  const index = new Map(editor.children.flatMap((node, i) => (isBlockElement(node) ? [[node.blockId, i] as const] : [])));
  const rows: PageRow[] = [];
  for (const child of Array.from(page.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const members = child.hasAttribute(GROUP) ? Array.from(child.querySelectorAll<HTMLElement>('[data-yoopta-block-id]')) : child.hasAttribute('data-yoopta-block-id') ? [child] : [];
    const indexes = members.flatMap((el) => {
      const id = idOf(el);
      const at = id === null || skip.has(id) ? undefined : index.get(id);
      return at === undefined ? [] : [at];
    });
    if (indexes.length > 0) rows.push({ element: child, first: Math.min(...indexes) });
  }
  return rows;
}

/** The row whose vertical extent holds `y`, by binary search (a long page has hundreds), or null in the space between rows. */
function rowAtY(rows: readonly HTMLElement[], y: number): HTMLElement | null {
  let low = 0;
  let high = rows.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const element = rows[mid];
    if (!element) break;
    const rect = element.getBoundingClientRect();
    if (y < rect.top) high = mid - 1;
    else if (y > rect.bottom) low = mid + 1;
    else return element;
  }
  return null;
}

/**
 * The block under the pointer for the handles: the block at `y`, or in a group the block of the column under `x` (the first or last
 * column when the pointer is beside the group) nearest `y`. 'keep' in the gap between two columns, where the handles of the column on
 * the right sit: the block they belong to stays.
 */
export function blockUnder(page: HTMLElement, x: number, y: number): HTMLElement | null | 'keep' {
  const rows = Array.from(page.children).filter((child): child is HTMLElement => child instanceof HTMLElement && (child.hasAttribute('data-yoopta-block-id') || child.hasAttribute(GROUP)));
  const row = rowAtY(rows, y);
  if (!row || !row.hasAttribute(GROUP)) return row;
  const columns = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-column-group]'));
  const first = columns[0];
  const last = columns[columns.length - 1];
  if (!first || !last) return null;
  const column = x < first.getBoundingClientRect().left ? first : x > last.getBoundingClientRect().right ? last : columns.find((el) => {
    const rect = el.getBoundingClientRect();
    return x >= rect.left && x <= rect.right;
  });
  if (!column) return 'keep';
  let best: HTMLElement | null = null;
  let distance = Infinity;
  for (const el of column.querySelectorAll<HTMLElement>('[data-yoopta-block-id]')) {
    const rect = el.getBoundingClientRect();
    const away = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    if (away < distance) {
      distance = away;
      best = el;
    }
  }
  return best;
}

/** The column drop under the pointer for the dragged blocks `ids`, or null (the drop is then between blocks). */
export function columnTargetAt(editor: Editor, page: HTMLElement, ids: readonly string[], x: number, y: number): ColumnTarget | null {
  const { found, indicator } = findDropTarget(x, y, blockElements(page, editor), ids, columnsOf(editor).layout(), idOf, page);
  return found && indicator ? { drop: found, mark: indicator } : null;
}

/** Drops the blocks of `run` into the columns, a toggle with its body (a drop beside a block of a full group does nothing). */
export function dropIntoColumns(editor: Editor, run: BlockRun, drop: DropPending): void {
  const store = columnsOf(editor);
  const idAt = (index: number) => {
    const node = editor.children[index];
    return isBlockElement(node) ? node.blockId : '';
  };
  const units = unitsOf(editor, run).map(({ head, body }) => ({ head: idAt(head), body: body.map(idAt) }));
  if (drop.type === 'new-column') {
    if (!isAtColumnLimit(drop.targetBlockId, store.layout())) store.newColumn(units, drop.targetBlockId, drop.side);
  } else store.insertInto(units.flatMap(({ head, body }) => [head, ...body]), drop.targetBlockId, drop.groupId, drop.columnIndex, drop.position);
}

/**
 * For a drop between blocks, read before the blocks move: the dragged blocks that sit in a column and are let go outside their
 * group's box, which then leave their columns, and whether the pointer was above the group. Null when none leave.
 */
export function leavingColumns(editor: Editor, page: HTMLElement, ids: readonly string[], x: number, y: number): { ids: string[]; preferBefore: boolean } | null {
  const meta = columnsOf(editor).layout();
  const inColumn = ids.filter((id) => meta.blocks[id]);
  if (inColumn.length === 0) return null;
  const groups = new Set(inColumn.map((id) => meta.blocks[id]?.groupId));
  for (const container of page.querySelectorAll<HTMLElement>(`[${GROUP}]`)) {
    const rect = container.getBoundingClientRect();
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom && groups.has(container.getAttribute(GROUP) ?? undefined)) return null;
  }
  const own = meta.blocks[inColumn[0] ?? '']?.groupId;
  const container = own ? page.querySelector<HTMLElement>(`[${GROUP}="${CSS.escape(own)}"]`) : null;
  return { ids: inColumn, preferBefore: !!container && y < container.getBoundingClientRect().top };
}
