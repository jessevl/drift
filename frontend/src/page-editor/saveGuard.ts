/**
 * @file saveGuard.ts
 * @description The last check before the page hands its content to the save (editor/setup/saveGuard): a document that would empty blocks which had text, when nothing the person did reached those blocks, is a
 * fault, never an edit, and is refused and logged instead of saved. The editor's value is always whole here, so the check is a
 * cheap invariant: every change to the document passes `editor.apply`, which records the blocks each operation reaches (by the
 * block at the top of its path, before it runs), and text Slate holds back on Android counts for the block it is in.
 * Used by: usePageSave.
 */
import type { Editor, Operation } from 'slate';
import { EDITOR_TO_PENDING_DIFFS } from 'slate-dom';
import { hollowedBlocks } from '@/editor/setup/saveGuard';
import type { StoredPage } from '@/editor/stored';
import type { BlockMap } from './adapter';
import { isBlockElement } from './types';

/** The ids of the blocks an operation reaches, read before it runs. */
function blocksOf(editor: Editor, op: Operation): string[] {
  if (op.type === 'set_selection') return [];
  const ids: string[] = [];
  const at = (index: number | undefined) => {
    const node = index === undefined ? undefined : editor.children[index];
    if (isBlockElement(node)) ids.push(node.blockId);
  };
  const top = op.path[0];
  at(top);
  // A top-level merge joins the block into the one before it; an inserted block is new to the base anyway.
  if (op.type === 'merge_node' && op.path.length === 1 && top !== undefined) at(top - 1);
  if (op.type === 'insert_node' && op.path.length === 1 && isBlockElement(op.node)) ids.push(op.node.blockId);
  return ids;
}

export interface SaveGuard {
  /** The blocks of `doc` that had text in `base` and are empty now though no edit reached them; empty when the save may go. */
  hollowed: (base: BlockMap, doc: BlockMap) => string[];
  /** The document handed over (or given by another device) is the new base: the blocks reached so far are forgotten. */
  reset: () => void;
}

/** Starts recording the blocks the editor's operations reach. */
export function guardSaves(editor: Editor): SaveGuard {
  const reached = new Set<string>();
  const { apply } = editor;
  editor.apply = (op) => {
    for (const id of blocksOf(editor, op)) reached.add(id);
    apply(op);
  };
  const pendingBlocks = () => {
    const ids = new Set<string>();
    for (const { path } of EDITOR_TO_PENDING_DIFFS.get(editor) ?? []) {
      const node = path[0] === undefined ? undefined : editor.children[path[0]];
      if (isBlockElement(node)) ids.add(node.blockId);
    }
    return ids;
  };
  return {
    hollowed: (base, doc) => {
      const pending = pendingBlocks();
      // The adapter keeps the map's values unknown; the guard checks each block's value before it reads it.
      return hollowedBlocks(base as StoredPage, doc as StoredPage, (id) => reached.has(id) || pending.has(id));
    },
    reset: () => reached.clear(),
  };
}
