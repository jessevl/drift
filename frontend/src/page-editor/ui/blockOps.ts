/**
 * @file blockOps.ts
 * @description What the page's block chrome does to whole blocks, on the one Slate editor: put a block of a type where the slash
 * menu was opened, move a run of blocks to a gap or one place up or down (a toggle with its body), duplicate, remove and turn them
 * into another type. Every change is one step of the history (one Undo) and keeps the ids of the blocks it moves or turns; a copy
 * gets fresh ids.
 * Used by: the slash menu, the block handle and its menu, the move keys, block selection and the phone bar (page-editor/ui).
 */
import { Editor, Node, Path, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { blockDef, textDef } from '../blocks';
import { newBlock, paragraphBlock, setBlockType } from '../commands';
import { newId } from '../ids';
import { isBlockElement, isVoidBlock, type BlockElement } from '../types';
import { stepDown, stepUp, withBodies } from './toggleUnits';

/** A run of top-level blocks, by index, `from` <= `to`. */
export interface BlockRun {
  from: number;
  to: number;
}

/** One history step: a batch of its own, never merged into the typing before it. */
export function asOneStep(editor: Editor, change: () => void): void {
  const run = () => Editor.withoutNormalizing(editor, change);
  if (HistoryEditor.isHistoryEditor(editor)) HistoryEditor.withNewBatch(editor, run);
  else run();
}

/** The index of the block with id `blockId`, or -1. */
export function blockIndex(editor: Editor, blockId: string): number {
  return editor.children.findIndex((node) => isBlockElement(node) && node.blockId === blockId);
}

/** The ids of the blocks of a run. */
export function runIds(editor: Editor, run: BlockRun): string[] {
  return editor.children.slice(run.from, run.to + 1).flatMap((node) => (isBlockElement(node) ? [node.blockId] : []));
}

function isEmptyText(node: unknown): node is BlockElement {
  return isBlockElement(node) && !isVoidBlock(node) && Node.string(node) === '';
}

function caretAt(editor: Editor, index: number, edge: 'start' | 'end' = 'start'): void {
  const path = [index];
  if (!Node.has(editor, path)) return;
  Transforms.select(editor, edge === 'start' ? Editor.start(editor, path) : Editor.end(editor, path));
}

/**
 * A block of `type` where the slash menu was opened (the block at `path`): an empty text block becomes it (keeping its id and
 * depth); after a block with text a fresh one goes below. A void (a divider) takes the empty line's place and the line, a
 * paragraph again, moves under it with the caret (both keep the line's depth: one made in a toggle's body stays in it), so what is typed next has somewhere to land.
 */
export function insertBlockOfType(editor: Editor, path: Path, type: string): void {
  const def = blockDef(type);
  const index = path[0] ?? 0;
  const block = editor.children[index];
  if (!def || !isBlockElement(block)) return;
  const empty = isEmptyText(block) && textDef(block.blockType) !== undefined;
  if (def.kind === 'text') {
    if (empty) {
      setBlockType(editor, [index], type);
      caretAt(editor, index);
      return;
    }
    const fresh: BlockElement = { ...newBlock(type), depth: block.depth };
    Transforms.insertNodes(editor, fresh, { at: [index + 1] });
    caretAt(editor, index + 1);
    return;
  }
  Editor.withoutNormalizing(editor, () => {
    if (empty) {
      if (block.blockType !== 'Paragraph') setBlockType(editor, [index], 'Paragraph');
      const made: BlockElement = { ...newBlock(type), depth: block.depth };
      Transforms.insertNodes(editor, made, { at: [index] });
    } else {
      const made: BlockElement[] = [{ ...newBlock(type), depth: block.depth }, { ...paragraphBlock(), depth: block.depth }];
      Transforms.insertNodes(editor, made, { at: [index + 1] });
    }
  });
  caretAt(editor, empty ? index + 1 : index + 2);
}

/**
 * Moves the run to the gap `gap` (0: above the first block, n: under the last), keeping the blocks' order, ids and depths. False
 * when the run already sits there.
 */
export function moveRunTo(editor: Editor, run: BlockRun, gap: number): boolean {
  const count = run.to - run.from + 1;
  if (gap >= run.from && gap <= run.to + 1) return false;
  asOneStep(editor, () => {
    if (gap < run.from) {
      // Upwards: each block in turn to its place; the ones placed already are above it and stay.
      for (let i = 0; i < count; i++) Transforms.moveNodes(editor, { at: [run.from + i], to: [gap + i] });
    } else {
      // Downwards: from the last block up, each to its final place (Slate's `to` is the place after the move).
      const first = gap - count;
      for (let i = count - 1; i >= 0; i--) Transforms.moveNodes(editor, { at: [run.from + i], to: [first + i] });
    }
  });
  return true;
}

/**
 * Moves the run one place up or down (past the block next to it, or past a whole toggle with its body), taking the bodies of the
 * toggles in it along (toggleUnits). False at the edge of the page.
 */
export function moveRunBy(editor: Editor, run: BlockRun, direction: -1 | 1): boolean {
  const whole = withBodies(editor, run);
  if (direction < 0) return whole.from > 0 && moveRunTo(editor, whole, stepUp(editor, whole));
  return whole.to < editor.children.length - 1 && moveRunTo(editor, whole, stepDown(editor, whole));
}

/** A deep copy of a node with fresh ids for the block and every element in it. */
function withFreshIds<T>(node: T): T {
  if (Array.isArray(node)) return node.map(withFreshIds) as T;
  if (node === null || typeof node !== 'object') return node;
  const copy: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) copy[key] = key === 'id' || key === 'blockId' ? newId() : withFreshIds(value);
  return copy as T;
}

/** Copies the run under itself; the caret goes to the end of the last copy (as Yoopta's duplicate focuses it). */
export function duplicateRun(editor: Editor, run: BlockRun): void {
  const copies = editor.children.slice(run.from, run.to + 1).map(withFreshIds);
  asOneStep(editor, () => Transforms.insertNodes(editor, copies, { at: [run.to + 1] }));
  caretAt(editor, run.to + copies.length, 'end');
}

/**
 * Removes the run. With `replace` (a letter typed or a paste over selected blocks) an empty paragraph takes its place with the
 * caret; else the caret goes to the end of the block above (the start of the one below at the top). A page is never left empty.
 */
export function removeRun(editor: Editor, run: BlockRun, replace = false): void {
  const all = run.from === 0 && run.to >= editor.children.length - 1;
  asOneStep(editor, () => {
    for (let i = run.to; i >= run.from; i--) Transforms.removeNodes(editor, { at: [i] });
    if (replace || all) Transforms.insertNodes(editor, paragraphBlock(), { at: [run.from] });
  });
  if (replace || all) caretAt(editor, run.from);
  else if (run.from > 0) caretAt(editor, run.from - 1, isVoidBlock(editor.children[run.from - 1]) ? 'start' : 'end');
  else caretAt(editor, 0);
}

/** Turns the text blocks of the run into `type` (voids stay as they are), keeping their text and ids. */
export function turnRunInto(editor: Editor, run: BlockRun, type: string): void {
  if (!textDef(type)) return;
  asOneStep(editor, () => {
    for (let i = run.from; i <= run.to; i++) {
      const node = editor.children[i];
      if (isBlockElement(node) && !isVoidBlock(node) && textDef(node.blockType)) setBlockType(editor, [i], type);
    }
  });
}
