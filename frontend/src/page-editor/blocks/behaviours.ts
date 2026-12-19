/**
 * @file behaviours.ts
 * @description Key behaviours several block types share: back to a
 * paragraph, Enter on an empty line leaving the block, list nesting with Tab and Shift+Tab, and Tab and Shift+Tab moving any
 * other text block into and out of a toggle's body (plugins/toggle/folding).
 * Used by: the block modules in page-editor/blocks.
 */
import { canNestUnder } from '@/editor/plugins/toggle/folding';
import { isBlockElement } from '../types';
import type { KeyContext } from './contract';

/** Back to a paragraph with the same text (Backspace in an empty code block or toggle, Enter in an empty quote or callout). */
export function toParagraph(ctx: KeyContext): boolean {
  ctx.setType('Paragraph');
  return true;
}

/** Enter in an empty quote or callout makes it a paragraph. */
export function paragraphWhenEmpty(ctx: KeyContext): boolean {
  return ctx.text === '' && toParagraph(ctx);
}

/** A list item: Enter on an empty one outdents it, or at the outer level makes it a paragraph. */
export function leaveEmptyItem(ctx: KeyContext): boolean {
  if (ctx.text !== '') return false;
  if (ctx.block.depth > 0) ctx.setDepth(ctx.block.depth - 1);
  else ctx.setType('Paragraph');
  return true;
}

/** Tab and Shift+Tab on a list item: one level in or out. */
export function nest(ctx: KeyContext, outdent: boolean): boolean {
  ctx.setDepth(ctx.block.depth + (outdent ? -1 : 1));
  return true;
}

/**
 * Tab and Shift+Tab on a block that is not a list item: one level into a toggle's body (only right under a toggle, or one level
 * deeper than the body line above it, never further), or one level out. False when it cannot move (the key is left to the page).
 */
export function nestInToggle(ctx: KeyContext, outdent: boolean): boolean {
  const depth = ctx.block.depth;
  if (outdent) {
    if (depth === 0) return false;
    ctx.setDepth(depth - 1);
    return true;
  }
  const index = ctx.path[0] ?? 0;
  const above = index > 0 ? ctx.editor.children[index - 1] : undefined;
  if (!isBlockElement(above) || !canNestUnder({ id: above.blockId, type: above.blockType, depth: above.depth }, depth)) return false;
  ctx.setDepth(depth + 1);
  return true;
}
