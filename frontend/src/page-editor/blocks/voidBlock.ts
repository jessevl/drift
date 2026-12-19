/**
 * @file voidBlock.ts
 * @description What a void block's view does to its own block: read its stored element and props, change props (one undo step
 * each), change the block's meta (an image's `align`), replace the block by other blocks (Save to drive, Make inline copy), remove
 * it, and the block wrapper of a fresh void block of a stored shape. The stored value stays the shape Yoopta writes: one element
 * `{ id, type, props, children: [{ text: '' }] }`.
 * Used by: the void block types (image, embed, links, bookmark, table of contents).
 */
import { Editor, Node, Path, Transforms } from 'slate';
import { ReactEditor, useReadOnly, useSlateStatic } from 'slate-react';
import { newId } from '../ids';
import { isBlockElement, type BlockElement } from '../types';

/** A void block's stored element. */
export interface VoidElement {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  children?: unknown[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The stored element of a void block (its value's first element), if it has one. */
export function voidElement(block: BlockElement): VoidElement | null {
  const first = block.value?.[0];
  return isRecord(first) && typeof first.type === 'string' ? (first as unknown as VoidElement) : null;
}

/** The stored props of a void block's element. */
export function voidProps(block: BlockElement): Record<string, unknown> {
  return voidElement(block)?.props ?? {};
}

/** The stored value of a fresh void element: `nodeType: 'void'` first, as Yoopta writes it. */
export function voidValue(elementType: string, props: Record<string, unknown>): unknown[] {
  return [{ id: newId(), type: elementType, children: [{ text: '' }], props: { nodeType: 'void', ...props } }];
}

/** A fresh void block of a stored type holding one element. */
export function voidBlock(blockType: string, elementType: string, props: Record<string, unknown>, meta?: Record<string, unknown>): BlockElement {
  const block: BlockElement = { type: 'block', blockId: newId(), blockType, depth: 0, value: voidValue(elementType, props), children: [{ text: '' }] };
  if (meta) block.meta = meta;
  return block;
}

/** The path of the block with this id, or null when it went. */
export function pathOfBlock(editor: Editor, blockId: string): Path | null {
  const index = editor.children.findIndex((node) => isBlockElement(node) && node.blockId === blockId);
  return index < 0 ? null : [index];
}

/** Merges `patch` into the props of the void block's element. False when the block went. */
export function setVoidProps(editor: Editor, blockId: string, patch: Record<string, unknown>): boolean {
  const path = pathOfBlock(editor, blockId);
  if (!path) return false;
  const block = Node.get(editor, path);
  if (!isBlockElement(block)) return false;
  const element = voidElement(block);
  if (!element || !block.value) return false;
  const value = [{ ...element, props: { ...element.props, ...patch } }, ...block.value.slice(1)];
  Transforms.setNodes<BlockElement>(editor, { value }, { at: path });
  return true;
}

/** Merges `patch` into the block's meta (`align`). */
export function setBlockMeta(editor: Editor, blockId: string, patch: Record<string, unknown>): void {
  const path = pathOfBlock(editor, blockId);
  if (!path) return;
  const block = Node.get(editor, path);
  if (!isBlockElement(block)) return;
  Transforms.setNodes<BlockElement>(editor, { meta: { ...block.meta, ...patch } }, { at: path });
}

/** Puts `blocks` where the block with this id is, in one undo step; the new blocks keep its depth. */
export function replaceBlock(editor: Editor, blockId: string, blocks: BlockElement[]): void {
  const path = pathOfBlock(editor, blockId);
  if (!path) return;
  const old = Node.get(editor, path);
  const depth = isBlockElement(old) ? old.depth : 0;
  Editor.withoutNormalizing(editor, () => {
    Transforms.removeNodes(editor, { at: path });
    Transforms.insertNodes(editor, blocks.map((block) => ({ ...block, depth })), { at: path, select: false });
  });
}

/** Removes the block with this id (the page keeps one block: an empty paragraph comes back through the normaliser). */
export function removeBlock(editor: Editor, blockId: string): void {
  const path = pathOfBlock(editor, blockId);
  if (path) Transforms.removeNodes(editor, { at: path });
}

/** The editor and whether it is read-only, for a void block's view. */
export function useVoidEditor(): { editor: Editor & ReactEditor; readOnly: boolean } {
  // Slate interop: Drift does not augment Slate's editor type (its types are read through guards, see types.ts), so the React editor is named here.
  const editor = useSlateStatic() as Editor & ReactEditor;
  return { editor, readOnly: useReadOnly() };
}
