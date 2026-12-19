/**
 * @file blockMenu.tsx
 * @description The block menu's entries (the handle beside a block opens it; the Menu key opens it over selected blocks), in the
 * suite's menu grammar (Frameer's context menu): AI (the AI panel beside the menu, blockMenuAi), Turn into (the text kinds, in a submenu), Duplicate,
 * Copy link to block (one block), Move up, Move down, then Delete. Each acts on the selected blocks, or on the one block the menu
 * was opened for, as one Undo step, and gives the focus back to the page.
 * Used by: BlockHandles, PageChrome.
 */
import type { Editor } from 'slate';
import { ReactEditor } from 'slate-react';
import { toastError, toastSuccess } from '@frameer/components';
import type { ContextMenuItem } from '@frameer/components/ui/ContextMenu';
import { MOD_KEY } from '@frameer/lib/shortcuts';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { mainSlashEntry, textDef } from '../blocks';
import { isBlockElement, isVoidBlock } from '../types';
import { duplicateRun, moveRunBy, removeRun, runIds, turnRunInto, type BlockRun } from './blockOps';
import { withBodies } from './toggleUnits';
import { blockSelectionOf } from './blockSelection';
import { blockMenuAiItem } from './blockMenuAi';
import { SlashIcon } from './SlashIcon';

/** The kinds a block can be turned into, in the menu's order. */
const TURN_INTO = ['Paragraph', 'HeadingOne', 'HeadingTwo', 'HeadingThree', 'BulletedList', 'NumberedList', 'TodoList', 'Blockquote', 'Callout', 'Code', 'Toggle'];

function focusPage(editor: Editor): void {
  try {
    ReactEditor.focus(editor as ReactEditor);
  } catch {
    // The page is gone (the menu outlived it).
  }
}

/** The link to a block: the page's address with the block's id as its fragment. */
function copyLink(blockId: string): void {
  const url = `${window.location.origin}${window.location.pathname}#${blockId}`;
  navigator.clipboard.writeText(url).then(
    () => toastSuccess('Link copied'),
    () => toastError('Could not copy the link'),
  );
}

/** The entries for `run`. */
export function blockMenuItems(editor: Editor, run: BlockRun, ai?: AiPageHost): ContextMenuItem[] {
  const blocks = editor.children.slice(run.from, run.to + 1).filter(isBlockElement);
  const single = blocks.length === 1 ? blocks[0] : undefined;
  const turnable = blocks.some((block) => !isVoidBlock(block) && textDef(block.blockType));
  // After a change the selection follows the blocks it is on (moved, turned) or ends (removed, copied).
  const act = (change: () => void) => () => {
    change();
    focusPage(editor);
  };
  const keepSelection = (change: () => void) => () => {
    const ends = blockSelectionOf(editor).ends();
    change();
    if (ends) blockSelectionOf(editor).select(ends.anchor, ends.focus);
    focusPage(editor);
  };
  const kinds: ContextMenuItem[] = TURN_INTO.flatMap((type) => {
    const slash = mainSlashEntry(type);
    if (!textDef(type) || !slash || single?.blockType === type) return [];
    return [{ id: `turn-${type}`, label: slash.title, icon: <SlashIcon icon={slash.icon} />, onClick: keepSelection(() => turnRunInto(editor, run, type)) }];
  });
  const items: ContextMenuItem[] = [];
  const aiItem = blockMenuAiItem(editor, run, ai);
  if (aiItem) items.push(aiItem);
  if (turnable && kinds.length > 0) items.push({ id: 'turn-into', label: 'Turn into', line: 'refresh', onClick: () => undefined, children: kinds });
  items.push({ id: 'duplicate', label: 'Duplicate', line: 'duplicates', onClick: act(() => duplicateRun(editor, run)) });
  // The AI row stands apart.
  const afterAi = aiItem ? items[1] : undefined;
  if (afterAi) items[1] = { ...afterAi, divider: true };
  if (single) items.push({ id: 'copy-link', label: 'Copy link to block', line: 'copylink', onClick: act(() => copyLink(single.blockId)) });
  if (run.from > 0) items.push({ id: 'move-up', label: 'Move up', line: 'arrowup', hint: `${MOD_KEY}⇧↑`, onClick: keepSelection(() => moveRunBy(editor, run, -1)) });
  if (withBodies(editor, run).to < editor.children.length - 1) items.push({ id: 'move-down', label: 'Move down', line: 'arrowdown', hint: `${MOD_KEY}⇧↓`, onClick: keepSelection(() => moveRunBy(editor, run, 1)) });
  items.push({ id: 'delete', label: 'Delete', line: 'trash', variant: 'danger', divider: true, hint: 'Del', onClick: act(() => removeRun(editor, run)) });
  return items;
}

/** The menu's accessible name. */
export function blockMenuLabel(editor: Editor, run: BlockRun): string {
  const count = runIds(editor, run).length;
  return count > 1 ? `Actions for ${count} blocks` : 'Block actions';
}
