/**
 * @file types.ts
 * @description The node shapes of the page editor's kernel. A page is one Slate document whose top-level nodes are block wrappers
 * (`type: 'block'`), one per stored block, carrying the block's id, type and depth. An editable wrapper holds exactly one content
 * element: the block's stored element (`{ id, type, props, children }`), so a block's Slate content is its stored `value` as it is.
 * A void wrapper (a divider, or a block type this kernel cannot edit yet: tables, pictures, embeds, tabs, toggles) keeps its stored
 * `value` untouched in `value` and has the one empty text child Slate requires. Which block types are text and which void is the
 * block-type registry's (`blocks/index.ts`).
 *
 * Slate's `CustomTypes` are deliberately not augmented: the augmentation is global to a TypeScript program and a stored
 * page can hold elements this version does not know. Nodes are read through the guards here instead.
 * Used by: the rest of page-editor.
 */
import { Element, type Descendant } from 'slate';

/** A text leaf with its marks. Other leaf keys are kept as they are. */
export interface TextLeaf {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  /** Drift's highlight and text colour, one mark (the format bar's colour menu): drawn as stored. */
  highlight?: { backgroundColor?: string; color?: string };
}

export type MarkKind = 'bold' | 'italic' | 'underline' | 'strike' | 'code';

/** A stored element inside a block (the content element), or an inline element (a link) inside one. */
export interface ContentElement {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  children: Descendant[];
}

/** One stored block, as a top-level Slate node. */
export interface BlockElement {
  type: 'block';
  blockId: string;
  /** The stored block type (`Paragraph`, `HeadingOne`, `Table`, ...). */
  blockType: string;
  depth: number;
  /** Meta keys other than order and depth (`align`), kept for the round trip. */
  meta?: Record<string, unknown>;
  /** Block keys other than id, type, meta and value, kept for the round trip. */
  extra?: Record<string, unknown>;
  /** Present only on a void block: the stored value, untouched. */
  value?: unknown[];
  children: Descendant[];
}

/** Inline elements a text block may hold. Any other element inside a block makes the block opaque (void), so it survives untouched. */
export const INLINE_TYPES: ReadonlySet<string> = new Set(['link']);
/** The deepest list level. */
export const MAX_DEPTH = 6;

export function isBlockElement(node: unknown): node is BlockElement {
  return Element.isElement(node) && (node as { type?: unknown }).type === 'block';
}

export function isContentElement(node: unknown): node is ContentElement {
  return Element.isElement(node) && typeof (node as { type?: unknown }).type === 'string' && (node as { type?: unknown }).type !== 'block';
}

/** Not a type guard: a block that is not void is still a block. */
export function isVoidBlock(node: unknown): boolean {
  return isBlockElement(node) && Array.isArray(node.value);
}

export function isInlineElement(node: unknown): node is ContentElement {
  return isContentElement(node) && INLINE_TYPES.has(node.type);
}
