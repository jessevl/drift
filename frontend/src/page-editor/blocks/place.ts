/**
 * @file place.ts
 * @description Where a block made from a picker goes (an embed, a link card, a bookmark): in place of the line the slash menu or
 * `@` was used in when that line is an empty paragraph, else right after it (text is never dropped).
 * The line is remembered by its block id when the picker opens, so edits made meanwhile (another device's) do not misplace it.
 * Used by: the embed and link block types, and the text helpers' `@` picker.
 */
import { Editor, Node, Path, Transforms } from 'slate';
import { isBlockElement, isVoidBlock, type BlockElement } from '../types';
import { pathOfBlock } from './voidBlock';

/** The id of the block at a top-level path, to find the line again once a picker is done. */
export function blockIdAt(editor: Editor, path: Path): string | null {
  const node = Node.has(editor, path.slice(0, 1)) ? Node.get(editor, path.slice(0, 1)) : null;
  return isBlockElement(node) ? node.blockId : null;
}

/** Puts `block` in place of the line with id `lineId` when it is an empty paragraph, else after it (at the end when it went); the caret goes on the new block. */
export function placeBlock(editor: Editor, lineId: string | null, block: BlockElement): void {
  const line = lineId ? pathOfBlock(editor, lineId) : null;
  const node = line ? Node.get(editor, line) : null;
  const empty = isBlockElement(node) && node.blockType === 'Paragraph' && !isVoidBlock(node) && Node.string(node).trim() === '';
  const at = line ? (empty ? line : Path.next(line)) : [editor.children.length];
  const placed = { ...block, depth: isBlockElement(node) ? node.depth : 0 };
  Editor.withoutNormalizing(editor, () => {
    if (empty && line) Transforms.removeNodes(editor, { at: line });
    Transforms.insertNodes(editor, placed, { at, select: false });
  });
  Transforms.select(editor, Editor.start(editor, at));
}
