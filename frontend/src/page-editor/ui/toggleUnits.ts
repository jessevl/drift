/**
 * @file toggleUnits.ts
 * @description A toggle moves with its body: the blocks after it that sit deeper, up to the next block at
 * its depth or shallower (the folding rule, editor/plugins/toggle/folding). A moved run takes the bodies of the toggles in it along,
 * and a move by one place steps over a whole toggle and its body, so a block never lands in another toggle's body unless dropped
 * there. Depths are kept, so the body stays as deep under the toggle as it was.
 * Used by: blockOps (moves by one place), useBlockDrag (the dragged run), blockMenu, columns/columnDrag (units dropped into columns).
 */
import type { Editor } from 'slate';
import { isBlockElement } from '../types';
import type { BlockRun } from './blockOps';

const depthAt = (editor: Editor, index: number): number => {
  const node = editor.children[index];
  return isBlockElement(node) ? node.depth : 0;
};

const isToggleAt = (editor: Editor, index: number): boolean => {
  const node = editor.children[index];
  return isBlockElement(node) && node.blockType === 'Toggle';
};

/** The index of the last block of the toggle at `index` with its body (the block itself when it is not a toggle or has no body). */
export function bodyEnd(editor: Editor, index: number): number {
  if (!isToggleAt(editor, index)) return index;
  const depth = depthAt(editor, index);
  let end = index;
  while (end + 1 < editor.children.length && depthAt(editor, end + 1) > depth) end++;
  return end;
}

/** The run with the bodies of the toggles in it. */
export function withBodies(editor: Editor, run: BlockRun): BlockRun {
  let to = run.to;
  for (let i = run.from; i <= to; i++) to = Math.max(to, bodyEnd(editor, i));
  return { from: run.from, to };
}

/** The blocks of a run as units: each block outside a body with the body it heads (empty for a block that is not a toggle). */
export function unitsOf(editor: Editor, run: BlockRun): Array<{ head: number; body: number[] }> {
  const units: Array<{ head: number; body: number[] }> = [];
  for (let i = run.from; i <= run.to; ) {
    const end = Math.min(bodyEnd(editor, i), run.to);
    units.push({ head: i, body: Array.from({ length: end - i }, (_, k) => i + 1 + k) });
    i = end + 1;
  }
  return units;
}

/**
 * Where a run whose first block sits at `depth` goes one place up: above the block before it, or above the whole toggle whose body
 * that block is in (a toggle at the run's depth or deeper; the run's own parent toggle is not stepped over).
 */
export function stepUp(editor: Editor, run: BlockRun): number {
  const above = run.from - 1;
  const depth = depthAt(editor, run.from);
  let start = above;
  for (let j = above; j >= 0; j--) {
    if (isToggleAt(editor, j) && bodyEnd(editor, j) >= above && depthAt(editor, j) >= depth) start = j;
    if (depthAt(editor, j) <= depth) break;
  }
  return start;
}

/** The gap a run goes to one place down: under the block after it, or under that block's body when it is a toggle. */
export function stepDown(editor: Editor, run: BlockRun): number {
  return bodyEnd(editor, run.to + 1) + 1;
}
