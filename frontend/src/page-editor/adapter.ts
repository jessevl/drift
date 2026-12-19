/**
 * @file adapter.ts
 * @description The stored page document (a Yoopta block map: `{ "<id>": { id, type, meta: { order, depth }, value } }`) to the one
 * Slate document of the page and back, so the kernel edits pages without any change to the server, the sync engine or the data.
 *
 * Each block becomes a top-level wrapper (`types.ts`) whose children are the block's `value` as stored, so a block's own Slate
 * paths are the wrapper's paths minus the first index (what the per-block editors and presence used). A block is edited as text
 * only when its type is a registered text type (`blocks/index.ts`) that can read its value (by default: the one element of that
 * type holding text and links); everything else (tables, pictures, embeds, tabs, toggles, a malformed block) becomes a void block
 * that carries its value untouched. Keys that are
 * not blocks (the column layout `__rowLayout`, a table's granular row keys, a leftover without a type) are carried in a sidecar
 * and written back as they came. A few legacy block types open as the blocks that replace them (`blocks/legacy.ts`).
 * Used by: the lab editor, adapter.test.
 */
import type { Descendant } from 'slate';
import { nestedDef, textDef } from './blocks';
import { upgradeLegacyBlocks } from './blocks/legacy';
import { assignOrders } from './orders';
import { INLINE_TYPES, isBlockElement, type BlockElement } from './types';

/** A stored page document. Values are unknown until read. */
export type BlockMap = Record<string, unknown>;

/** The Slate document of a page, and the stored keys that are not blocks. */
export interface SlatePage {
  nodes: BlockElement[];
  sidecar: Record<string, unknown>;
}

interface StoredBlock {
  id?: unknown;
  type: string;
  meta: { order: number; depth?: unknown } & Record<string, unknown>;
  value: unknown[];
  [key: string]: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Whether a stored key holds a block (a type, a meta with an order, a value); other keys are carried as they are. */
export function isStoredBlock(v: unknown): v is StoredBlock {
  return isRecord(v) && typeof v.type === 'string' && isRecord(v.meta) && typeof v.meta.order === 'number' && Array.isArray(v.value);
}

const isText = (n: unknown): boolean => isRecord(n) && typeof n.text === 'string' && !('children' in n);

/** Text, or a known inline element that holds only text. */
function isInlineContent(n: unknown): boolean {
  if (isText(n)) return true;
  return isRecord(n) && typeof n.type === 'string' && INLINE_TYPES.has(n.type) && Array.isArray(n.children) && n.children.length > 0 && n.children.every(isText);
}

/** The default reading of a text type's value: its one element of the type's element, holding text and links, as it is. */
function editableValue(value: readonly unknown[], elementType: string): Descendant[] | null {
  if (value.length !== 1) return null;
  const element = value[0];
  if (!(isRecord(element) && element.type === elementType && Array.isArray(element.children) && element.children.length > 0 && element.children.every(isInlineContent))) return null;
  // Slate interop: the stored element is a plain object of the stored shape; it becomes the wrapper's child as it is.
  return value as Descendant[];
}

/** The Slate children of a block the kernel can edit (its registered text or nested type reads the value), or null: the block stays void. */
function editableChildren(block: StoredBlock): Descendant[] | null {
  const nested = nestedDef(block.type);
  if (nested) return nested.fromStored(block.value);
  const def = textDef(block.type);
  if (!def) return null;
  return def.fromStored ? def.fromStored(block.value) : editableValue(block.value, def.element);
}

function toNode(key: string, block: StoredBlock): BlockElement {
  const { id, type, meta, value, ...extra } = block;
  const metaRest: Record<string, unknown> = { ...meta };
  const depth = meta.depth;
  delete metaRest.order;
  delete metaRest.depth;
  const node: BlockElement = {
    type: 'block',
    blockId: typeof id === 'string' && id !== '' ? id : key,
    blockType: type,
    depth: typeof depth === 'number' && Number.isInteger(depth) && depth >= 0 ? depth : 0,
    children: [{ text: '' }],
  };
  if (Object.keys(metaRest).length > 0) node.meta = metaRest;
  if (Object.keys(extra).length > 0) node.extra = extra;
  const children = editableChildren(block);
  if (children) node.children = children;
  else node.value = value;
  return node;
}

/** The page document as one Slate document. Blocks come in their stored order; a document with no block gets one empty paragraph. */
export function blockMapToSlate(doc: BlockMap): SlatePage {
  const blocks: Array<{ key: string; block: StoredBlock; index: number }> = [];
  const sidecar: Record<string, unknown> = {};
  Object.entries(doc).forEach(([key, value], index) => {
    if (isStoredBlock(value)) blocks.push({ key, block: value, index });
    else sidecar[key] = value;
  });
  blocks.sort((a, b) => a.block.meta.order - b.block.meta.order || a.index - b.index);
  // Blocks this editor opens as others (Tabs as toggles, an old Pdf as an embed): stored so only once the page is edited.
  const nodes = upgradeLegacyBlocks(blocks).map(({ key, block }) => toNode(key, block as StoredBlock));
  return { nodes: nodes.length > 0 ? nodes : [emptyParagraph()], sidecar };
}

/** A text or nested block's stored value: its registered type's `toStored`, or the children as they are. */
function storedValue(node: BlockElement): unknown[] {
  const toStored = textDef(node.blockType)?.toStored;
  return toStored ? toStored(node.children) : node.children;
}

/** The stored order of the block with this id in `previous`, if it has one. */
function storedOrder(previous: BlockMap, id: string): number | undefined {
  const block = previous[id];
  return isStoredBlock(block) ? block.meta.order : undefined;
}

/**
 * The Slate document as the stored block map: ids, types, depth, meta and other keys as the nodes carry them. The order is the
 * position: without `previous` (the document as last stored) the blocks are numbered 0, 1, 2...; with it, each block keeps its
 * stored order wherever the blocks still come in that order, so only new and moved blocks change (`orders.ts`).
 */
export function slateToBlockMap(nodes: readonly Descendant[], sidecar: Record<string, unknown> = {}, previous?: BlockMap): BlockMap {
  const blocks = nodes.filter(isBlockElement);
  const orders = previous ? assignOrders(blocks.map((node) => storedOrder(previous, node.blockId))) : blocks.map((_node, index) => index);
  const out: BlockMap = {};
  blocks.forEach((node, index) => {
    out[node.blockId] = {
      id: node.blockId,
      type: node.blockType,
      meta: { order: orders[index] ?? index, depth: node.depth, ...node.meta },
      value: node.value ?? storedValue(node),
      ...node.extra,
    };
  });
  return { ...out, ...sidecar };
}

/** A block with one empty paragraph, with fresh ids (the document's default). */
export function emptyParagraph(blockId = 'block-1', elementId = 'element-1'): BlockElement {
  return {
    type: 'block',
    blockId,
    blockType: 'Paragraph',
    depth: 0,
    children: [{ id: elementId, type: 'paragraph', children: [{ text: '' }], props: { nodeType: 'block' } } as Descendant],
  };
}
