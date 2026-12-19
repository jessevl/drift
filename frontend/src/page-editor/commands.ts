/**
 * @file commands.ts
 * @description Block-level commands of the page: the block around the caret, a fresh block of a registered type, changing a
 * block's type (wrapper and its element together), its depth, Tab on the selected blocks (each type's own `tab` hook), joining a
 * block into the one above, voids, the key context the block types' hooks get, and marks.
 * Used by: withBlocks, BlockEditor, the AI bridge (aiHost), remote.
 */
import { Editor, Node, Path, Point, Range, Transforms, type Descendant } from 'slate';
import { blockDef, textDef } from './blocks';
import { nestInToggle } from './blocks/behaviours';
import type { KeyContext } from './blocks/contract';
import { newId } from './ids';
import { MAX_DEPTH, isBlockElement, isVoidBlock, type BlockElement, type ContentElement, type MarkKind } from './types';

/** The top-level block the selection's anchor is in. */
export function currentBlock(editor: Editor): [BlockElement, Path] | null {
  const { selection } = editor;
  if (!selection) return null;
  const index = selection.anchor.path[0];
  if (index === undefined) return null;
  const node = editor.children[index];
  return isBlockElement(node) ? [node, [index]] : null;
}

/** The top-level blocks the selection touches. */
export function selectedBlocks(editor: Editor): Array<[BlockElement, Path]> {
  const { selection } = editor;
  if (!selection) return [];
  const [start, end] = Range.edges(selection);
  const out: Array<[BlockElement, Path]> = [];
  for (let i = start.path[0] ?? 0; i <= (end.path[0] ?? -1); i++) {
    const node = editor.children[i];
    if (isBlockElement(node)) out.push([node, [i]]);
  }
  return out;
}

/** A fresh block of a registered type (a paragraph for a type the registry does not know). */
export function newBlock(blockType: string, text = ''): BlockElement {
  const def = blockDef(blockType) ?? blockDef('Paragraph');
  if (def?.kind === 'void') return { type: 'block', blockId: newId(), blockType: def.type, depth: 0, value: def.emptyValue(), children: [{ text: '' }] };
  // Slate interop: a nested type's stored value is its Slate children as they are.
  if (def?.kind === 'nested') return { type: 'block', blockId: newId(), blockType: def.type, depth: 0, children: def.emptyValue() as Descendant[] };
  const element: ContentElement = { id: newId(), type: def?.element ?? 'paragraph', children: [{ text }], props: def?.defaultProps() ?? { nodeType: 'block' } };
  // Slate interop: the content element is a Slate element of the kernel's shape.
  return { type: 'block', blockId: newId(), blockType: def?.type ?? 'Paragraph', depth: 0, children: [element as Descendant] };
}

/** A fresh paragraph block. */
export function paragraphBlock(text = ''): BlockElement {
  return newBlock('Paragraph', text);
}

/** Makes the text block at `path` a text block of `blockType`, keeping its text and id; the element gets the new type's fresh props. */
export function setBlockType(editor: Editor, path: Path, blockType: string, props: Record<string, unknown> = {}): void {
  const def = textDef(blockType);
  if (!def) return;
  Editor.withoutNormalizing(editor, () => {
    Transforms.setNodes<BlockElement>(editor, { blockType }, { at: path });
    Transforms.setNodes<ContentElement>(editor, { type: def.element, props: { ...def.defaultProps(), ...props } }, { at: path.concat(0) });
  });
}

export function setDepth(editor: Editor, path: Path, depth: number): void {
  Transforms.setNodes<BlockElement>(editor, { depth: Math.max(0, Math.min(MAX_DEPTH, depth)) }, { at: path });
}

/** What a block type's key hook gets for the block at `path`, with the caret where the selection's anchor is. */
export function keyContext(editor: Editor, block: BlockElement, path: Path): KeyContext {
  const anchor = editor.selection?.anchor;
  return {
    editor,
    block,
    path,
    text: Node.string(block).trim(),
    atStart: anchor ? Point.equals(anchor, Editor.start(editor, path)) : false,
    atEnd: anchor ? Point.equals(anchor, Editor.end(editor, path)) : false,
    setType: (blockType, props) => setBlockType(editor, path, blockType, props),
    setDepth: (depth) => setDepth(editor, path, depth),
    leave: () => leaveBlock(editor, path),
  };
}

/** The caret goes to the empty paragraph after the block at `path`, or into a new paragraph there. */
export function leaveBlock(editor: Editor, path: Path): void {
  const next = Path.next(path);
  const after = Node.has(editor, next) ? Node.get(editor, next) : null;
  if (isBlockElement(after) && after.blockType === 'Paragraph' && !isVoidBlock(after) && Node.string(after) === '') Transforms.select(editor, Editor.start(editor, next));
  else Transforms.insertNodes(editor, paragraphBlock(), { at: next, select: true });
}

/** Tab and Shift+Tab: each selected block's own `tab` hook (list items nest). False when no block took it (the key is left to the page). */
export function indentBlocks(editor: Editor, outdent: boolean): boolean {
  let handled = false;
  Editor.withoutNormalizing(editor, () => {
    for (const [block, path] of selectedBlocks(editor)) {
      // A void (a divider, a picture) moves into and out of a toggle's body as a paragraph does.
      const tab = isVoidBlock(block) ? nestInToggle : blockDef(block.blockType)?.keys?.tab;
      if (tab?.(keyContext(editor, block, path), outdent)) handled = true;
    }
  });
  return handled;
}

/** ArrowDown with a collapsed caret at the end of a block: the block type's own `arrowDownAtEnd` (a code block leaves). */
export function arrowDownAtEnd(editor: Editor): boolean {
  const entry = currentBlock(editor);
  if (!entry || !editor.selection || !Range.isCollapsed(editor.selection) || isVoidBlock(entry[0])) return false;
  const hook = blockDef(entry[0].blockType)?.keys?.arrowDownAtEnd;
  if (!hook) return false;
  const ctx = keyContext(editor, entry[0], entry[1]);
  return ctx.atEnd && hook(ctx);
}

/** A key pressed inside a block that its type takes first (`keys.keydown`: a table's arrows and row keys). True when taken. */
export function blockTypeKey(editor: Editor, event: KeyboardEvent): boolean {
  const entry = currentBlock(editor);
  if (!entry || event.isComposing || isVoidBlock(entry[0])) return false;
  const hook = blockDef(entry[0].blockType)?.keys?.keydown;
  return hook ? hook(keyContext(editor, entry[0], entry[1]), event) : false;
}

/**
 * Joins the text block at `path` into the text block above it; the caret goes where they meet. Done by hand rather than with
 * Slate's merge across wrappers, which leaves an empty wrapper behind when the moved element holds more than one leaf.
 */
export function joinWithPrevious(editor: Editor, path: Path): void {
  const prevPath = Path.previous(path);
  const join = Editor.pointRef(editor, Editor.end(editor, prevPath));
  Editor.withoutNormalizing(editor, () => {
    Transforms.moveNodes(editor, { at: path.concat(0), to: prevPath.concat(1) });
    Transforms.removeNodes(editor, { at: path });
    Transforms.mergeNodes(editor, { at: prevPath.concat(1) });
  });
  const point = join.unref();
  if (point) Transforms.select(editor, point);
}

/** Puts the caret on a void block (it shows as selected; Backspace again removes it). */
export function selectVoid(editor: Editor, path: Path): void {
  Transforms.select(editor, Editor.start(editor, path));
}

/** Removes the void block at `path`; the caret goes to the end of the block above, else the start of the one below. */
export function removeVoid(editor: Editor, path: Path): void {
  Transforms.removeNodes(editor, { at: path });
  if (editor.children.length === 0) {
    Transforms.insertNodes(editor, paragraphBlock(), { at: [0] });
  }
  const index = path[0] ?? 0;
  const target = index > 0 ? [index - 1] : [0];
  const node = Node.get(editor, target);
  Transforms.select(editor, index > 0 && !isVoidBlock(node) ? Editor.end(editor, target) : Editor.start(editor, target));
}

export function isMarkActive(editor: Editor, mark: MarkKind): boolean {
  const marks = Editor.marks(editor) as Record<string, unknown> | null;
  return marks?.[mark] === true;
}

export function toggleMark(editor: Editor, mark: MarkKind): void {
  if (isMarkActive(editor, mark)) Editor.removeMark(editor, mark);
  else Editor.addMark(editor, mark, true);
}
