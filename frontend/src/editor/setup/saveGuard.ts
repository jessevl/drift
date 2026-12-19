/**
 * @file saveGuard.ts
 * @description The last check before a page's content is handed to its save: a save that would empty blocks which had text, when the person did not change those blocks, is a fault of the editor (a block read before it was drawn saved an essay as empty headings), never an edit, and must not reach the device or the server.
 * Used by: page-editor/saveGuard.
 */
import { Node } from 'slate';
import type { StoredBlock, StoredPage } from '@/editor/stored';

/** The text of a block: every leaf of its elements, tables and nested lists included. */
function textOf(block: StoredBlock): string {
  // Slate interop: a block's value is a list of Slate elements, which Node.string reads.
  return block.value.reduce((text, node) => text + Node.string(node as unknown as Node), '');
}

/**
 * The blocks that had text in `before` and are empty in `after` although `edited` says the person did not change them.
 * Blocks that did not change can keep the same object, so only the ones that changed are read.
 */
export function hollowedBlocks(before: StoredPage, after: StoredPage, edited: (id: string) => boolean): string[] {
  const hollow: string[] = [];
  for (const [id, block] of Object.entries(after)) {
    const earlier = before[id];
    if (!earlier || earlier === block || edited(id) || !Array.isArray(block?.value) || !Array.isArray(earlier.value)) continue;
    if (textOf(block).trim() === '' && textOf(earlier).trim() !== '') hollow.push(id);
  }
  return hollow;
}
