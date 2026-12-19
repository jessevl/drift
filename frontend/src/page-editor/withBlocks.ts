/**
 * @file withBlocks.ts
 * @description The page's block behaviour on one Slate editor. The kernel does what a paragraph does: Enter splits the block and the new block gets a new
 * id (at the start of a line it opens an empty line above), Backspace at the start of a block joins it to the block
 * above (whatever its type or depth), voids are stepped over and removed whole. Where a block type differs, its registry entry's key hooks decide first
 * (`blocks/index.ts`); the markdown shortcuts on Space and Enter come from the registry too. The normaliser keeps the document a
 * list of block wrappers with unique ids. A selection from a block's start into a later block is removed by `rangeDelete.ts`.
 *
 * Every change runs on the one editor, so the caret never leaves the contenteditable: a phone's keyboard is not restarted.
 * Ported from harbour@2e8cf12:frontend/src/ui/rich/richEditor.ts (withRich: insertBreak, deleteBackward, insertText; the shape of
 * the overrides and the empty-line exits).
 * Used by: BlockEditor, withBlocks.test.
 */
import { Editor, Element, Node, Path, Point, Range, Text, Transforms, type Descendant } from 'slate';
import { HistoryEditor } from 'slate-history';
import { BLOCK_TYPES, blockDef, nestedDef, nestedDefOfElement, textDef, textDefOfElement } from './blocks';
import { currentBlock, joinWithPrevious, keyContext, newBlock, paragraphBlock, removeVoid, selectVoid, setBlockType } from './commands';
import { newId } from './ids';
import { deleteFromBlockStart } from './rangeDelete';
import { applyWordShortcut } from './wordShortcuts';
import { isBlockElement, isContentElement, isInlineElement, isVoidBlock, type BlockElement, type ContentElement } from './types';

/** A fresh element of a text block type (a paragraph's when the type is not a registered text type). */
function freshElement(blockType: string): ContentElement {
  const def = textDef(blockType) ?? textDef('Paragraph');
  return { id: newId(), type: def?.element ?? 'paragraph', props: def?.defaultProps() ?? { nodeType: 'block' }, children: [] };
}

/** Enter on a paragraph whose whole text is a registered Enter shortcut (``` fence, ---). True when one applied. */
function enterShortcut(editor: Editor, path: Path, text: string): boolean {
  for (const def of BLOCK_TYPES) {
    const match = def.shortcuts?.enter?.exec(text);
    if (!match) continue;
    if (def.kind === 'text') {
      Editor.withoutNormalizing(editor, () => {
        Transforms.delete(editor, { at: Editor.range(editor, path) });
        setBlockType(editor, path, def.type, def.shortcuts?.propsOf?.(match) ?? {});
      });
      return true;
    }
    // A void goes above and this line, emptied, stays where the caret is: the caret never changes element.
    Editor.withoutNormalizing(editor, () => {
      Transforms.delete(editor, { at: Editor.range(editor, path) });
      Transforms.insertNodes(editor, newBlock(def.type), { at: path });
    });
    Transforms.select(editor, Editor.start(editor, Path.next(path)));
    return true;
  }
  return false;
}

/**
 * Enter (or Shift+Enter) over a selection that reaches across blocks removes it and splits nothing
 * (the remainders join, the caret at the join). Inside one block it removes the selection, then splits.
 */
function removedAcrossBlocks(editor: Editor): boolean {
  const { selection } = editor;
  if (!selection || Range.isCollapsed(selection) || selection.anchor.path[0] === selection.focus.path[0]) return false;
  Editor.deleteFragment(editor);
  return true;
}

/** A nested block (a table) is editable but has its own shape, so neighbours never merge into or out of it. */
function isNestedBlock(node: Node): boolean {
  return isBlockElement(node) && !isVoidBlock(node) && nestedDef(node.blockType) !== undefined;
}

export function withBlocks<T extends Editor>(editor: T): T {
  const { isVoid, isInline, apply, normalizeNode, insertBreak, deleteBackward, deleteForward, deleteFragment, insertText } = editor;

  editor.isVoid = (element) => isVoidBlock(element) || isVoid(element);
  editor.isInline = (element) => isInlineElement(element) || isInline(element);

  // A split's new half is a new block (or element): it gets its own id in the operation itself, so undo, redo and the history
  // carry the same id. Operations replayed by undo and redo, or applied from another device, are not saved and keep theirs.
  editor.apply = (op) => {
    if (op.type === 'split_node' && (!HistoryEditor.isHistoryEditor(editor) || HistoryEditor.isSaving(editor) !== false)) {
      const key = op.path.length === 1 ? 'blockId' : op.path.length === 2 ? 'id' : null;
      // Slate interop: a split's properties are the new node's own keys, which Slate types as a partial base node.
      if (key && key in op.properties) op = { ...op, properties: { ...op.properties, [key]: newId() } as Partial<Node> };
    }
    apply(op);
  };

  editor.insertBreak = () => {
    if (removedAcrossBlocks(editor)) return;
    if (editor.selection && Range.isExpanded(editor.selection)) Editor.deleteFragment(editor);
    const entry = currentBlock(editor);
    if (!entry || !editor.selection) return insertBreak();
    const [block, path] = entry;
    const def = blockDef(block.blockType);
    const ctx = keyContext(editor, block, path);
    if (def?.keys?.enter?.(ctx)) return;
    if (isVoidBlock(block)) {
      Transforms.insertNodes(editor, paragraphBlock(), { at: Path.next(path), select: true });
      return;
    }
    if (block.blockType === 'Paragraph' && enterShortcut(editor, path, ctx.text)) return;
    if (ctx.atStart && !ctx.atEnd) {
      // Enter at the start of a line opens an empty line above; the text keeps its block (and its id), the caret stays in it.
      const above = def?.kind === 'text' && def.continues ? { ...newBlock(def.type), depth: block.depth } : paragraphBlock();
      Transforms.insertNodes(editor, above, { at: path, select: false });
      return;
    }
    Editor.withoutNormalizing(editor, () => {
      Transforms.splitNodes(editor, { always: true, match: (_n, p) => p.length === 1 });
      const next = Path.next(path);
      const made = Node.get(editor, next);
      if (def?.keys?.afterSplit && isBlockElement(made)) def.keys.afterSplit(keyContext(editor, made, next));
    });
  };

  // Shift+Enter: a line break inside the block (Slate's default splits it), unless the block type leaves on it (code).
  editor.insertSoftBreak = () => {
    if (removedAcrossBlocks(editor)) return;
    if (editor.selection && Range.isExpanded(editor.selection)) Editor.deleteFragment(editor);
    const entry = currentBlock(editor);
    if (entry && !isVoidBlock(entry[0]) && blockDef(entry[0].blockType)?.keys?.softBreak?.(keyContext(editor, entry[0], entry[1]))) return;
    if (entry && isVoidBlock(entry[0])) return editor.insertBreak();
    insertText('\n');
  };

  // A selection from a block's start into a later block has its own rules (rangeDelete.ts).
  editor.deleteFragment = (options) => {
    if (!deleteFromBlockStart(editor)) deleteFragment(options);
  };

  editor.deleteBackward = (unit) => {
    const { selection } = editor;
    const entry = currentBlock(editor);
    if (!selection || !Range.isCollapsed(selection) || !entry) return deleteBackward(unit);
    const [block, path] = entry;
    if (isVoidBlock(block)) return removeVoid(editor, path);
    if (!Point.equals(selection.anchor, Editor.start(editor, path))) return deleteBackward(unit);
    if (blockDef(block.blockType)?.keys?.backspaceAtStart?.(keyContext(editor, block, path))) return;
    const index = path[0] ?? 0;
    if (index === 0) return;
    const prevPath = [index - 1];
    if (isVoidBlock(Node.get(editor, prevPath))) {
      // An empty line under a divider or a table goes; a line with text stays and the block above is selected first.
      if (Node.string(block) === '') Transforms.removeNodes(editor, { at: path });
      return selectVoid(editor, prevPath);
    }
    if (isNestedBlock(Node.get(editor, prevPath))) {
      // A table above is never merged into: an empty line goes, and the caret moves to the end of the table's last cell.
      if (Node.string(block) === '') Transforms.removeNodes(editor, { at: path });
      return Transforms.select(editor, Editor.end(editor, prevPath));
    }
    joinWithPrevious(editor, path);
  };

  editor.deleteForward = (unit) => {
    const { selection } = editor;
    const entry = currentBlock(editor);
    if (!selection || !Range.isCollapsed(selection) || !entry) return deleteForward(unit);
    const [block, path] = entry;
    if (isVoidBlock(block)) return removeVoid(editor, path);
    if (!Point.equals(selection.anchor, Editor.end(editor, path))) return deleteForward(unit);
    const next = Path.next(path);
    if (!Node.has(editor, next)) return;
    if (isVoidBlock(Node.get(editor, next))) return selectVoid(editor, next);
    if (isNestedBlock(Node.get(editor, next))) {
      // Likewise a table below: an empty line goes, and the caret moves to the start of the table's first cell.
      if (Node.string(block) === '') {
        Transforms.removeNodes(editor, { at: path });
        return Transforms.select(editor, Editor.start(editor, path));
      }
      return Transforms.select(editor, Editor.start(editor, next));
    }
    joinWithPrevious(editor, next);
  };

  editor.insertText = (text, options) => {
    const { selection } = editor;
    const entry = currentBlock(editor);
    if (text === ' ' && selection && Range.isCollapsed(selection) && entry && !isVoidBlock(entry[0])) {
      const [block, path] = entry;
      // A Space typed at the end of what a block holds so far may be one of Drift's markdown shortcuts (`* `, `1. `, `- [ ] `).
      if (Point.equals(selection.anchor, Editor.end(editor, entry[1]))) {
        const before = Node.string(block);
        const match = BLOCK_TYPES.find((def) => def.kind === 'text' && (def.shortcuts?.spaceFrom ?? ['Paragraph']).includes(block.blockType) && def.shortcuts?.space?.test(before));
        if (match) {
          Editor.withoutNormalizing(editor, () => {
            Transforms.delete(editor, { at: Editor.range(editor, path) });
            setBlockType(editor, path, match.type);
          });
          return;
        }
      }
      // Anywhere in the line, a word at its start (`# `, `h1 `, `p `, `- `) turns it into that block and keeps the rest.
      if (applyWordShortcut(editor, block, path, selection.anchor)) return;
    }
    insertText(text, options);
  };

  editor.normalizeNode = (entry, options) => {
    const [node, path] = entry;
    // Whole blocks put inside a line (Slate's own fragment paste, a drop) move out a level at a time to the top, where blocks live.
    if (path.length > 1 && isBlockElement(node)) {
      Transforms.liftNodes(editor, { at: path });
      return;
    }
    const top = path.length > 0 ? editor.children[path[0] ?? 0] : undefined;
    // A nested block (a table) keeps its own shape: its type's rule, for the wrapper and everything inside it.
    const nested = isBlockElement(top) && !isVoidBlock(top) ? nestedDef(top.blockType) : undefined;
    if (path.length === 0) {
      if (normalizeRoot(editor)) return;
    } else if (nested) {
      if (nested.normalize?.(editor, entry)) return;
    } else if (path.length === 1 && isBlockElement(node) && !isVoidBlock(node)) {
      if (normalizeTextBlock(editor, node, path)) return;
    }
    normalizeNode(entry, options);
  };

  return editor;
}

/** Every top-level node is a block wrapper, and no two share an id. True when it changed something (normalising goes on). */
function normalizeRoot(editor: Editor): boolean {
  if (editor.children.length === 0) {
    Transforms.insertNodes(editor, paragraphBlock(), { at: [0] });
    return true;
  }
  for (const [index, child] of editor.children.entries()) {
    if (isBlockElement(child)) continue;
    const at = [index];
    if (Text.isText(child)) {
      Transforms.wrapNodes(editor, freshElement('Paragraph') as Element, { at });
      return true;
    }
    const blockType = isContentElement(child) ? (textDefOfElement(child.type) ?? nestedDefOfElement(child.type))?.type : undefined;
    // Slate interop: a stray top-level element (a paste of foreign nodes) is wrapped as its block, or kept untouched as a void one.
    const wrapper: BlockElement = blockType
      ? { type: 'block', blockId: newId(), blockType, depth: 0, children: [] }
      : { type: 'block', blockId: newId(), blockType: isContentElement(child) ? child.type : 'Unknown', depth: 0, value: [child], children: [{ text: '' }] };
    if (blockType) Transforms.wrapNodes(editor, wrapper, { at });
    else {
      Transforms.removeNodes(editor, { at });
      Transforms.insertNodes(editor, wrapper, { at });
    }
    return true;
  }
  // Slate passes the operation only now and then, so the ids are checked on every pass: a Set over the blocks, microseconds for 500.
  const seen = new Set<string>();
  for (const [index, child] of editor.children.entries()) {
    if (!isBlockElement(child)) continue;
    if (seen.has(child.blockId)) {
      Transforms.setNodes<BlockElement>(editor, { blockId: newId() }, { at: [index] });
      return true;
    }
    seen.add(child.blockId);
  }
  return false;
}

/** A text block holds exactly one element of its type. True when it changed something. */
function normalizeTextBlock(editor: Editor, block: BlockElement, path: Path): boolean {
  const first: Descendant | undefined = block.children[0];
  if (first === undefined || Text.isText(first)) {
    // A wrapper emptied by a delete across blocks: it goes, unless it is the page's only block.
    if (editor.children.length > 1 && Node.string(block) === '') {
      Transforms.removeNodes(editor, { at: path });
      return true;
    }
    // Slate interop: a fresh content element is a Slate element of the kernel's shape.
    if (first === undefined) Transforms.insertNodes(editor, { ...freshElement(block.blockType), children: [{ text: '' }] } as Element, { at: path.concat(0) });
    else Transforms.wrapNodes(editor, freshElement(block.blockType) as Element, { at: path, match: (_n, p) => p.length === 2 });
    return true;
  }
  if (block.children.length > 1) {
    // Two elements in one block (a paste): the second starts a block of its own.
    Transforms.splitNodes(editor, { at: path.concat(1) });
    return true;
  }
  if (isContentElement(first) && first.type !== textDef(block.blockType)?.element) {
    const blockType = textDefOfElement(first.type)?.type;
    if (blockType) Transforms.setNodes<BlockElement>(editor, { blockType }, { at: path });
    else Transforms.setNodes<ContentElement>(editor, { type: textDef(block.blockType)?.element ?? 'paragraph' }, { at: path.concat(0) });
    return true;
  }
  return false;
}
