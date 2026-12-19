/**
 * @file folding.ts
 * @description Which blocks a closed toggle hides: the blocks after it that sit deeper than it, up to the next block at its depth or shallower. Pure, so the rule is tested without a browser.
 * Used by: useToggleFolding.
 */

export interface FoldBlock {
  id: string;
  type: string;
  depth: number;
}

/** The ids hidden by closed toggles, for blocks in page order. A toggle inside a closed toggle is hidden too, and its own state does not matter then. */
export function hiddenBlockIds(blocks: readonly FoldBlock[], isOpen: (id: string) => boolean): Set<string> {
  const hidden = new Set<string>();
  // The depth below which blocks are hidden, while inside a closed toggle (null outside one).
  let closedAt: number | null = null;
  for (const block of blocks) {
    if (closedAt !== null && block.depth > closedAt) {
      hidden.add(block.id);
      continue;
    }
    closedAt = block.type === 'Toggle' && !isOpen(block.id) ? block.depth : null;
  }
  return hidden;
}

/** Whether a block may be indented one more level by Tab: only into a toggle's body, or deeper into a body it is already in. */
export function canNestUnder(previous: FoldBlock | undefined, depth: number): boolean {
  if (!previous) return false;
  return previous.type === 'Toggle' ? depth <= previous.depth : depth < previous.depth;
}
