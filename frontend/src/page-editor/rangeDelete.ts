/**
 * @file rangeDelete.ts
 * @description Removing a selection that starts at the start of a block and reaches into a later one
 * (editor/setup/blockRange.ts `planReplacement`): the blocks it covers whole go whole, and what is left of the last block keeps that
 * block's kind. Slate's own delete keeps the first block's kind, and for a selection that ends at the start of a block (Ctrl+Shift+Home
 * from there) it pulls the end back and leaves the first block behind, emptied. A selection that starts inside a block is Slate's:
 * the first block keeps its kind, as in Drift.
 * Used by: withBlocks.
 */
import { Editor, Point, Range, Transforms } from 'slate';
import { paragraphBlock } from './commands';
import { isBlockElement, isVoidBlock } from './types';
import { nestedDef } from './blocks';

/** True when the selection was removed here; false leaves it to Slate. */
export function deleteFromBlockStart(editor: Editor): boolean {
  const { selection } = editor;
  if (!selection || Range.isCollapsed(selection)) return false;
  const [start, end] = Range.edges(selection);
  const first = start.path[0];
  const last = end.path[0];
  if (first === undefined || last === undefined || first === last || !Point.equals(start, Editor.start(editor, [first]))) return false;
  const lastBlock = editor.children[last];
  const wholeLast = Point.equals(end, Editor.end(editor, [last]));
  // Part of a table: its cells keep their shape, so that is left to Slate's delete (which never merges out of a table).
  if (!wholeLast && isBlockElement(lastBlock) && !isVoidBlock(lastBlock) && nestedDef(lastBlock.blockType)) return false;
  const pageLength = editor.children.length;
  Editor.withoutNormalizing(editor, () => {
    const upTo = wholeLast ? last : last - 1;
    for (let index = upTo; index >= first; index--) Transforms.removeNodes(editor, { at: [index] });
    if (!wholeLast) {
      // The last block is now at `first`: its text up to the end of the selection goes.
      const tailEnd = { path: [first, ...end.path.slice(1)], offset: end.offset };
      const tailStart = Editor.start(editor, [first]);
      if (!Point.equals(tailStart, tailEnd)) Transforms.delete(editor, { at: { anchor: tailStart, focus: tailEnd } });
      Transforms.select(editor, Editor.start(editor, [first]));
    } else if (upTo - first + 1 === pageLength) {
      // The whole page went: a page always has a line to type in.
      Transforms.insertNodes(editor, paragraphBlock(), { at: [0] });
      Transforms.select(editor, Editor.start(editor, [0]));
    } else {
      Transforms.select(editor, first > 0 ? Editor.end(editor, [first - 1]) : Editor.start(editor, [0]));
    }
  });
  return true;
}
