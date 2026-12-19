/**
 * @file aiHost.ts
 * @description The AI menu's view of the page (editor/ai/aiHost's AiPageHost): what is chosen is the editor's own selection,
 * across blocks as the browser draws it, each text block the registry marks rewritable one part cut to the chosen stretch at the
 * edges (code, voids and blocks no type edits are skipped and counted), or on a phone the block at the caret when nothing is chosen.
 * A rewrite goes into each part as word edits (items/ai/wordDiff), so the marks and links of the words it keeps stay, all parts in
 * one step of the history (one Undo); a summary goes in as a new paragraph below the selection. The AI panel's other ways in
 * take whole blocks (Select blocks), the text blocks above a "/" line, and write new blocks (aiBlocks: Turn into, Key points, Continue
 * writing), refused when the chosen text changed. The target's shape and the words are editor/ai/rewriteTarget's.
 * Used by: PageSurface, aiHost.test, the slash menu (its point helpers).
 */
import { Editor, Node, Range, Transforms, type Point } from 'slate';
import { ReactEditor } from 'slate-react';
import type { AiPageHost } from '@/editor/ai/aiHost';
import type { RewritePart, RewriteTarget } from '@/editor/ai/rewriteTarget';
import { wordEdits } from '@/items/ai/wordDiff';
import { emptyLine, insertAiBlocks } from './aiBlocks';
import { textDef } from './blocks';
import { paragraphBlock } from './commands';
import { isBlockElement, isVoidBlock, type BlockElement } from './types';

function indexOfBlock(editor: Editor, blockId: string): number {
  return editor.children.findIndex((node) => isBlockElement(node) && node.blockId === blockId);
}

/** How many characters into the block at `index` the point is. */
export function offsetIn(editor: Editor, index: number, point: Point): number {
  return Editor.string(editor, { anchor: Editor.start(editor, [index]), focus: point }).length;
}

/** The point `offset` characters into the block at `index` (the end of the earlier leaf at a boundary, so typed text takes its marks). */
export function pointAt(editor: Editor, index: number, offset: number): Point {
  let left = offset;
  const block = editor.children[index];
  if (block) {
    for (const [leaf, path] of Node.texts(block)) {
      if (left <= leaf.text.length) return { path: [index, ...path], offset: left };
      left -= leaf.text.length;
    }
  }
  return Editor.end(editor, [index]);
}

/** The parts of the blocks at `indexes` (in page order), the first cut at `start` and the last at `end` (null: the block whole). */
function partsAt(editor: Editor, indexes: readonly number[], start: Point | null, end: Point | null): RewriteTarget | null {
  const parts: RewritePart[] = [];
  let skipped = 0;
  let lastBlock: BlockElement | null = null;
  const first = indexes[0];
  const last = indexes[indexes.length - 1];
  for (const index of indexes) {
    const block = editor.children[index];
    if (!isBlockElement(block)) continue;
    lastBlock = block;
    if (isVoidBlock(block) || !textDef(block.blockType)?.rewritable) {
      skipped += 1;
      continue;
    }
    const whole = Node.string(block);
    let from = index === first && start ? offsetIn(editor, index, start) : 0;
    let to = index === last && end ? offsetIn(editor, index, end) : whole.length;
    // The spaces at the edges of a choice stay out of it.
    while (from < to && /\s/.test(whole[from] ?? '')) from += 1;
    while (to > from && /\s/.test(whole[to - 1] ?? '')) to -= 1;
    if (to > from) parts.push({ blockId: block.blockId, type: block.blockType, from, to, text: whole.slice(from, to), blockText: whole });
  }
  return parts.length > 0 && lastBlock ? { parts, skipped, lastBlockId: lastBlock.blockId } : null;
}

/** The parts of the blocks from `first` to `last`, cut at `start` and `end` (null: the block whole). */
function partsOf(editor: Editor, first: number, last: number, start: Point | null, end: Point | null): RewriteTarget | null {
  return partsAt(editor, Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i), start, end);
}

/** These blocks, whole, in page order (the block menu's, Select blocks'). */
function slateBlocksTarget(editor: Editor, blockIds: readonly string[]): RewriteTarget | null {
  const wanted = new Set(blockIds);
  const indexes = editor.children.flatMap((node, index) => (isBlockElement(node) && wanted.has(node.blockId) ? [index] : []));
  return partsAt(editor, indexes, null, null);
}

/** Every text block above a line (the "/" line), whole; its `lastBlockId` is the line itself, where the result lands. */
function slateAboveTarget(editor: Editor, lineId: string): RewriteTarget | null {
  const line = indexOfBlock(editor, lineId);
  const target = line > 0 ? partsOf(editor, 0, line - 1, null, null) : null;
  return target ? { ...target, lastBlockId: lineId } : null;
}

/** What the menu works on: the selection, or with `caretBlock` the block at a collapsed caret. */
export function slateRewriteTarget(editor: Editor, caretBlock: boolean): RewriteTarget | null {
  const { selection } = editor;
  if (!selection) return null;
  if (Range.isExpanded(selection)) {
    const [start, end] = Range.edges(selection);
    return partsOf(editor, start.path[0] ?? 0, end.path[0] ?? 0, start, end);
  }
  const index = selection.anchor.path[0];
  return caretBlock && index !== undefined ? partsOf(editor, index, index, null, null) : null;
}

export function slateStillAsAsked(editor: Editor, target: RewriteTarget): boolean {
  return target.parts.every((part) => {
    const block = editor.children[indexOfBlock(editor, part.blockId)];
    return block !== undefined && Node.string(block) === part.blockText;
  });
}

function caretAtEnd(editor: Editor, index: number): void {
  Transforms.select(editor, Editor.end(editor, [index]));
  try {
    ReactEditor.focus(editor as ReactEditor);
  } catch {
    // A headless editor (the tests) has no page to focus.
  }
}

export function slateApplyRewrite(editor: Editor, target: RewriteTarget, texts: string[]): boolean {
  if (texts.length !== target.parts.length || !slateStillAsAsked(editor, target)) return false;
  // One tick, one batch of operations: slate-history makes it one step.
  Editor.withoutNormalizing(editor, () => {
    target.parts.forEach((part, i) => {
      const index = indexOfBlock(editor, part.blockId);
      const next = (texts[i] ?? part.text).replace(/\s*\n+\s*/g, ' ').trim();
      if (index < 0 || !next) return;
      // From the last edit to the first, so the offsets of those still to come stay as they were.
      for (const edit of wordEdits(part.text, next).reverse()) {
        const at = part.from + edit.at;
        if (edit.remove > 0) Transforms.delete(editor, { at: { anchor: pointAt(editor, index, at), focus: pointAt(editor, index, at + edit.remove) } });
        if (edit.insert) Transforms.insertText(editor, edit.insert, { at: pointAt(editor, index, at) });
      }
    });
  });
  const last = target.parts[target.parts.length - 1];
  const index = last ? indexOfBlock(editor, last.blockId) : -1;
  if (index >= 0) caretAtEnd(editor, index);
  return true;
}

export function slateInsertSummary(editor: Editor, target: RewriteTarget, text: string): boolean {
  if (!slateStillAsAsked(editor, target)) return false;
  const index = indexOfBlock(editor, target.lastBlockId);
  if (index < 0) return false;
  Transforms.insertNodes(editor, paragraphBlock(text.replace(/\s*\n+\s*/g, ' ').trim()), { at: [index + 1] });
  caretAtEnd(editor, index + 1);
  return true;
}

/** The AI host of a page editor; `readOnly` is read when asked. */
export function slateAiHost(editor: Editor, readOnly: () => boolean): AiPageHost {
  return {
    root: () => {
      try {
        return ReactEditor.toDOMNode(editor as ReactEditor, editor);
      } catch {
        return null;
      }
    },
    readOnly,
    target: (caretBlock) => slateRewriteTarget(editor, caretBlock),
    stillAsAsked: (target) => slateStillAsAsked(editor, target),
    applyRewrite: (target, texts) => slateApplyRewrite(editor, target, texts),
    insertSummary: (target, text) => slateInsertSummary(editor, target, text),
    endSelection: () => {
      if (editor.selection && Range.isExpanded(editor.selection)) Transforms.collapse(editor, { edge: 'end' });
    },

    // The AI panel's ways in and new blocks; the block menu's target, which needs the block selection, is aiBlockRange's.
    blocksTarget: (blockIds) => slateBlocksTarget(editor, blockIds),
    aboveTarget: (lineId) => slateAboveTarget(editor, lineId),
    emptyLine: (lineId) => emptyLine(editor, lineId),
    insertBlocks: (target, blocks, where) => {
      if (!slateStillAsAsked(editor, target)) return false;
      const last = insertAiBlocks(editor, target, blocks, where);
      if (last < 0) return false;
      if (!isVoidBlock(editor.children[last])) caretAtEnd(editor, last);
      return true;
    },
  };
}
