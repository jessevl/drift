/**
 * @file aiBlocks.ts
 * @description The page's part of the AI panel's new blocks: an AI result's paragraphs, bulleted items, to-dos or
 * table (editor/ai's AiBlock) become page blocks through the stored shape (storedAiBlock, read by the
 * adapter), so the page stores them like any other block; they go in place of the target's text blocks, below its last block, or on a
 * "/" line (which they replace when it is empty, else they go under it, so text typed before the "/" stays), as one step of the
 * history, at the depth of the block they take the place of (in a toggle's body they stay in it). Also emptying a "/" line.
 * Used by: aiHost (slateAiHost).
 */
import { Node, Transforms, type Editor } from 'slate';
import type { AiBlock, AiBlocksWhere } from '@/editor/ai/aiHost';
import { storedAiBlock } from '@/editor/ai/menus/storedAiBlocks';
import type { RewriteTarget } from '@/editor/ai/rewriteTarget';
import { blockMapToSlate } from './adapter';
import { newId } from './ids';
import { isBlockElement, isVoidBlock, type BlockElement } from './types';
import { asOneStep, blockIndex } from './ui/blockOps';

/** The page blocks for an AI result, at `depth`. */
export function aiBlockNodes(blocks: readonly AiBlock[], depth = 0): BlockElement[] {
  const map = Object.fromEntries(
    blocks.map((block, order) => {
      const id = newId();
      return [id, { id, ...storedAiBlock(block), meta: { order, depth } }];
    }),
  );
  return blocks.length > 0 ? blockMapToSlate(map).nodes : [];
}

const depthAt = (editor: Editor, index: number): number => {
  const node = editor.children[index];
  return isBlockElement(node) ? node.depth : 0;
};

/** Where the blocks go and which blocks they replace (indexes now), or null when a block it needs is gone. */
function placeFor(editor: Editor, target: RewriteTarget, where: AiBlocksWhere): { at: number; remove: number[] } | null {
  if (typeof where === 'object') {
    const line = blockIndex(editor, where.line);
    const node = editor.children[line];
    if (line < 0 || !isBlockElement(node)) return null;
    const empty = !isVoidBlock(node) && Node.string(node).trim() === '';
    return empty ? { at: line, remove: [line] } : { at: line + 1, remove: [] };
  }
  if (where === 'below') {
    const last = blockIndex(editor, target.lastBlockId);
    return last < 0 ? null : { at: last + 1, remove: [] };
  }
  const indexes = target.parts.map((part) => blockIndex(editor, part.blockId)).filter((index) => index >= 0);
  if (indexes.length === 0) return null;
  indexes.sort((a, b) => a - b);
  return { at: indexes[0] ?? 0, remove: indexes };
}

/**
 * Writes the blocks as one step; returns the index of the last one, or -1 when there is nothing to write or a block it needs is
 * gone. The caller has checked that the target still reads as asked.
 */
export function insertAiBlocks(editor: Editor, target: RewriteTarget, blocks: readonly AiBlock[], where: AiBlocksWhere): number {
  const place = blocks.length > 0 ? placeFor(editor, target, where) : null;
  if (!place) return -1;
  const nodes = aiBlockNodes(blocks, depthAt(editor, place.remove[0] ?? place.at - 1));
  if (nodes.length === 0) return -1;
  asOneStep(editor, () => {
    // From the last to the first, so the indexes of those still to go stay as they were; all are at or after `at`.
    for (const index of [...place.remove].reverse()) Transforms.removeNodes(editor, { at: [index] });
    Transforms.insertNodes(editor, nodes, { at: [place.at] });
  });
  return place.at + nodes.length - 1;
}

/** Empties a "/" line: the "/" and what was typed after it, when the line still has them (the slash menu takes them out as it runs an entry). */
export function emptyLine(editor: Editor, lineId: string): void {
  const index = blockIndex(editor, lineId);
  const node = editor.children[index];
  if (index < 0 || !isBlockElement(node) || isVoidBlock(node)) return;
  const text = Node.string(node);
  const slash = /(^|\s)\/\S*$/.exec(text);
  if (!slash) return;
  const from = slash.index + (slash[1] ?? '').length;
  let left = from;
  for (const [leaf, path] of Node.texts(node)) {
    if (left <= leaf.text.length) {
      Transforms.delete(editor, { at: { path: [index, ...path], offset: left }, distance: text.length - from, unit: 'character' });
      return;
    }
    left -= leaf.text.length;
  }
}
