/**
 * @file shape.ts
 * @description The table block's shape in the page: what stored value it edits (one `table` element of `table-row`s of
 * `table-data-cell`s holding text and links, as Yoopta writes it; anything else stays a void block, kept as stored), the rule that
 * keeps that shape while editing (Drift's withTableNormalize, plus what one editor for the page needs: a block that lost its table
 * goes, a second element in the block starts a block of its own), and lookups of the table, row and cell at a point.
 * Used by: the table block (table.tsx), its keys and editor overrides, its views.
 */
import { Editor, Element, Node, Path, Text, Transforms, type Descendant, type Location, type NodeEntry } from 'slate';
import { isTable, isTableCell, isTableRow } from '@/editor/plugins/table/commandSets/helpers';
import type { TableCellElement, TableElement } from '@/editor/plugins/table/types';
import { textDefOfElement } from '..';
import { newId } from '../../ids';
import { INLINE_TYPES, isBlockElement, type BlockElement, type ContentElement } from '../../types';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLeaf = (n: unknown): boolean => isRecord(n) && typeof n.text === 'string' && !('children' in n);
const isInline = (n: unknown): boolean =>
  isLeaf(n) || (isRecord(n) && typeof n.type === 'string' && INLINE_TYPES.has(n.type) && Array.isArray(n.children) && n.children.length > 0 && n.children.every(isLeaf));
const hasChildren = (n: unknown, type: string, every: (child: unknown) => boolean): boolean =>
  isRecord(n) && n.type === type && Array.isArray(n.children) && n.children.length > 0 && n.children.every(every);

/** The Slate children of a stored table value, as they are, or null when the value is not a table this block edits. */
export function tableFromStored(value: readonly unknown[]): Descendant[] | null {
  if (value.length !== 1) return null;
  const cell = (n: unknown) => hasChildren(n, 'table-data-cell', isInline);
  const row = (n: unknown) => hasChildren(n, 'table-row', cell);
  // Slate interop: the stored table is a plain object of the stored shape; it becomes the wrapper's child as it is.
  return hasChildren(value[0], 'table', row) ? (value as Descendant[]) : null;
}

/** A fresh cell, as Yoopta's normaliser makes one around a stray child. */
const cellAround = (): TableCellElement => ({ id: newId(), type: 'table-data-cell', children: [], props: { width: 200, asHeader: false, backgroundColor: null } });

/** Keeps a table block's shape. Called for its wrapper and every node inside it; true when it changed something. */
export function normalizeTable(editor: Editor, [node, path]: NodeEntry): boolean {
  if (path.length === 1 && isBlockElement(node)) return normalizeWrapper(editor, node, path);
  if (isTable(node)) {
    if (path.length > 2) {
      // A table inside a cell (a paste) gives up its text to the cell.
      Transforms.unwrapNodes(editor, { at: path });
      return true;
    }
    for (const [child, childPath] of Node.children(editor, path)) {
      if (isTableRow(child)) continue;
      // Slate interop: a stray cell (or text) is wrapped in a row of its own.
      if (isTableCell(child)) Transforms.wrapNodes(editor, { id: newId(), type: 'table-row', children: [], props: { backgroundColor: null } } as Element, { at: childPath });
      else Transforms.removeNodes(editor, { at: childPath });
      return true;
    }
    // The first row all header cells: the table has a header row (Drift's rule, for a table pasted from another app).
    const firstRow = (node.children[0] as { children?: Array<{ props?: { asHeader?: boolean } }> } | undefined)?.children ?? [];
    if (!node.props?.headerRow && firstRow.length > 0 && firstRow.every((cell) => cell.props?.asHeader === true)) {
      Transforms.setNodes<ContentElement>(editor, { props: { ...node.props, headerRow: true } }, { at: path });
      return true;
    }
    return false;
  }
  if (isTableRow(node)) {
    if (path.length > 3) {
      Transforms.unwrapNodes(editor, { at: path });
      return true;
    }
    for (const [child, childPath] of Node.children(editor, path)) {
      if (isTableCell(child)) continue;
      // Slate interop: a row's stray child is wrapped in a default cell (Drift's rule).
      Transforms.wrapNodes(editor, cellAround() as unknown as Element, { at: childPath });
      return true;
    }
    return false;
  }
  if (isTableCell(node)) {
    if (path.length > 4) {
      Transforms.unwrapNodes(editor, { at: path });
      return true;
    }
    // A cell holds text and links: a block element pasted into it gives up its text.
    for (const [child, childPath] of Node.children(editor, path)) {
      if (Text.isText(child) || isInline(child)) continue;
      Transforms.unwrapNodes(editor, { at: childPath });
      return true;
    }
  }
  return false;
}

/** The wrapper holds exactly one table. */
function normalizeWrapper(editor: Editor, block: BlockElement, path: Path): boolean {
  const [first] = block.children;
  if (block.children.length > 1) {
    // Two elements in one block (a paste or a split): the second starts a block of its own.
    Transforms.splitNodes(editor, { at: path.concat(1) });
    return true;
  }
  if (isTable(first)) return false;
  // The table went (its last row deleted): the block becomes the text it holds, or goes.
  const textType = Element.isElement(first) ? textDefOfElement((first as { type?: string }).type ?? '')?.type : undefined;
  if (textType) Transforms.setNodes<BlockElement>(editor, { blockType: textType }, { at: path });
  else Transforms.removeNodes(editor, { at: path });
  return true;
}

/** The cell at or above `at`, with its path. */
export function cellEntry(editor: Editor, at: Location | undefined = editor.selection ?? undefined): [TableCellElement, Path] | null {
  if (!at) return null;
  try {
    const entry = Editor.above(editor, { at, match: isTableCell });
    return entry ? [entry[0] as unknown as TableCellElement, entry[1]] : null;
  } catch {
    return null;
  }
}

/** The table block a top-level index holds (its table element's path is `[index, 0]`), or null. */
export function tableAt(editor: Editor, index: number): TableElement | null {
  const block = editor.children[index];
  const first = isBlockElement(block) ? block.children[0] : undefined;
  return isTable(first) ? first : null;
}

/** Whether the top-level block at `index` is a table the caret edits. */
export const isTableBlock = (editor: Editor, index: number | undefined): boolean => index !== undefined && tableAt(editor, index) !== null;
