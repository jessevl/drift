/**
 * @file cursorState.ts
 * @description What a person's caret and selection look like on the wire and in the DOM: the presence `state` of a page (`{ b: block id, a: anchor, h: head }`, offsets counted in the characters of the block's text), reading it back defensively, and the two conversions between a DOM position and such an offset.
 *
 * Offsets are counted over the text nodes of the block's element, so two browsers showing the same document agree on them without sharing Slate paths.
 * Used by: RemoteCursors.
 */

export interface CursorState {
  /** The id of the block the selection's head is in. */
  b: string;
  /** Selection anchor and head, as character offsets inside that block. */
  a: number;
  h: number;
}

/** Reads a peer's presence state; anything that is not a well-formed cursor is no cursor. */
export function parseCursor(state: unknown): CursorState | null {
  if (typeof state !== 'object' || state === null) return null;
  const { b, a, h } = state as Record<string, unknown>;
  if (typeof b !== 'string' || b === '' || b.length > 64) return null;
  if (typeof a !== 'number' || typeof h !== 'number' || !Number.isInteger(a) || !Number.isInteger(h) || a < 0 || h < 0) return null;
  return { b, a, h };
}

/** The characters of text in `block` before the DOM position (`node`, `offset`). */
export function offsetInBlock(block: Element, node: Node, offset: number): number {
  const range = block.ownerDocument.createRange();
  range.selectNodeContents(block);
  range.setEnd(node, offset);
  return range.toString().length;
}

/** The DOM position of a character offset in `block`: the end of its text when the offset is past it, the block itself when it has no text. */
export function positionInBlock(block: Element, offset: number): { node: Node; offset: number } {
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let remaining = offset;
  let last: Text | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node as Text;
    last = text;
    if (remaining <= text.length) return { node: text, offset: remaining };
    remaining -= text.length;
  }
  return last ? { node: last, offset: last.length } : { node: block, offset: 0 };
}

/** The cursor state of the browser's current selection when it lies in the editor `area`, or null when it is elsewhere. A selection across blocks is shown as a caret at its head. */
export function cursorOfSelection(area: Element, selection: Selection | null): CursorState | null {
  if (!selection || !selection.anchorNode || !selection.focusNode) return null;
  if (!area.contains(selection.anchorNode) || !area.contains(selection.focusNode)) return null;
  const head = selection.focusNode instanceof Element ? selection.focusNode : selection.focusNode.parentElement;
  const headBlock = head?.closest('[data-yoopta-block-id]');
  const id = headBlock?.getAttribute('data-yoopta-block-id');
  if (!headBlock || !id) return null;
  const h = offsetInBlock(headBlock, selection.focusNode, selection.focusOffset);
  const anchor = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode.parentElement;
  const sameBlock = anchor?.closest('[data-yoopta-block-id]') === headBlock;
  return { b: id, a: sameBlock ? offsetInBlock(headBlock, selection.anchorNode, selection.anchorOffset) : h, h };
}
