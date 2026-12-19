/**
 * @file convert.ts
 * @description "Convert to database" in the page: once the base is made beside the page (plugins/table/convertTable), the table block is swapped for an embed of the base in one undo step, and undo and redo are followed
 * for half an hour (the base goes to the trash when the table comes back, and is restored when the embed does).
 * Used by: TableView.
 */
import type { Editor } from 'slate';
import { HistoryEditor } from 'slate-history';
import { watchConversion } from '@/editor/plugins/table/convertTable';
import { isBlockElement } from '../../types';
import { watchEditor } from '../../ui/withInsertUi';
import { replaceBlock, voidBlock } from '../voidBlock';

/** Swaps the table block for an embed of the base (one undo step) and follows undo and redo. Returns the stop of that watch. */
export function replaceTableWithBase(editor: Editor, target: { blockId: string; tableId: string }, base: { id: string; viewId: string }, height: number): () => void {
  const embed = voidBlock('ItemEmbed', 'item-embed', { itemId: base.id, display: 'card', viewId: base.viewId, height });
  const swap = () => replaceBlock(editor, target.blockId, [embed]);
  if (HistoryEditor.isHistoryEditor(editor)) HistoryEditor.withNewBatch(editor, swap);
  else swap();
  // The page's blocks as stored: a void block keeps its value, an edited one holds it as its children.
  const read = () => editor.children.filter(isBlockElement).map((block) => ({ type: block.blockType, value: block.value ?? block.children }));
  return watchConversion((onChange) => watchEditor(editor, onChange), read, target.tableId, base.id);
}
