/**
 * @file columnsSlash.ts
 * @description The slash menu's "Columns": two paragraphs, "Column 1" and
 * "Column 2", side by side in a new group of two halves, with the caret at the start of the first (useColumnLayout `insertColumns`).
 * They take the place of the line the menu was opened in when that line is empty, and go under it when it holds text. Not offered inside a column. One Undo step.
 * Used by: the slash menu (ui/slashController).
 */
import { Editor, Node, Transforms } from 'slate';
import { textDef } from '../blocks';
import type { SlashEntry } from '../blocks/contract';
import { paragraphBlock } from '../commands';
import { isBlockElement, isVoidBlock } from '../types';
import { asOneStep } from '../ui/blockOps';
import { columnsOf } from './columnStore';

/** Two paragraphs side by side at the block at `index` (in its place when it is an empty text line, else under it). */
export function insertColumns(editor: Editor, index: number): void {
  const block = editor.children[index];
  if (!isBlockElement(block)) return;
  const replace = !isVoidBlock(block) && !!textDef(block.blockType) && Node.string(block) === '';
  const left = paragraphBlock('Column 1');
  const right = paragraphBlock('Column 2');
  const at = replace ? index : index + 1;
  asOneStep(editor, () => {
    if (replace) Transforms.removeNodes(editor, { at: [index] });
    Transforms.insertNodes(editor, [left, right], { at: [at] });
  });
  columnsOf(editor).pairUp(left.blockId, right.blockId);
  // The focus is in the page already (the menu was typed there).
  Transforms.select(editor, Editor.start(editor, [at]));
}

export const columnsSlash: SlashEntry = {
  title: 'Columns',
  description: 'Side-by-side block layout',
  group: 'Blocks',
  icon: 'line:columns',
  aliases: ['cols', 'layout', 'side by side'],
  run: ({ editor, path }) => insertColumns(editor, path[0] ?? 0),
  available: (at) => !at || !columnsOf(at.editor).inColumn(at.blockId),
};
