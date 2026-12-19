/**
 * @file wordShortcuts.ts
 * @description The markdown words that turn a line into another block when Space follows them at the line's start, wherever
 * the caret is: `# ` typed before "Hello" makes Heading 1 "Hello",
 * `p ` makes a heading a paragraph again, `- ` a list item. The word goes and the rest of the line stays; a block already of
 * that type, and a block whose text is literal (code), are left alone. Each type lists its words (`shortcuts.words`).
 * A block that holds no text (a divider, a table of contents, a bookmark, a table) takes the line's place when the line is
 * otherwise empty, as the slash menu puts it; with text left on the line it goes above the line, which keeps its text and the
 * caret.
 * Used by: withBlocks (Space in `insertText`).
 */
import { Editor, Node, Path, Transforms, type Point } from 'slate';
import { BLOCK_TYPES, textDef } from './blocks';
import { placeBlock } from './blocks/place';
import { newBlock, setBlockType } from './commands';
import type { BlockElement } from './types';

/** Applies the word before `caret` in the text block at `path`, if it is one; true when it did (the Space is not typed). */
export function applyWordShortcut(editor: Editor, block: BlockElement, path: Path, caret: Point): boolean {
  const own = textDef(block.blockType);
  if (!own || own.shortcuts?.literal) return false;
  const word = Editor.string(editor, { anchor: Editor.start(editor, path), focus: caret });
  const def = BLOCK_TYPES.find((type) => type.type !== block.blockType && type.shortcuts?.words?.includes(word));
  if (!def) return false;
  Editor.withoutNormalizing(editor, () => {
    Transforms.delete(editor, { at: { anchor: Editor.start(editor, path), focus: caret } });
    if (def.kind === 'text') {
      setBlockType(editor, path, def.type);
      Transforms.select(editor, Editor.start(editor, path));
      return;
    }
    const line = Node.get(editor, path) as BlockElement;
    const placed: BlockElement = { ...newBlock(def.type), depth: line.depth };
    if (Node.string(line) !== '') {
      // Text left on the line: the new block goes above it, and the caret stays at the start of the text.
      Transforms.insertNodes(editor, placed, { at: path, select: false });
      Transforms.select(editor, Editor.start(editor, Path.next(path)));
      return;
    }
    if (block.blockType !== 'Paragraph') setBlockType(editor, path, 'Paragraph');
    if (def.kind === 'nested') {
      // A table takes the empty line's place with the caret in its first cell, as the slash menu's "Table".
      placeBlock(editor, line.blockId, placed);
      return;
    }
    // A void takes the empty line's place and the line, a paragraph, stays under it with the caret, as the slash menu does.
    Transforms.insertNodes(editor, placed, { at: path, select: false });
    Transforms.select(editor, Editor.start(editor, Path.next(path)));
  });
  return true;
}
