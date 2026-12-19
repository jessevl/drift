/**
 * @file openAiPanel.ts
 * @description Opens the AI panel from its ways in that are not a selection, through the page's AI host, whichever editor it is: the block
 * menu's AI row (beside the block menu, for its block or every chosen block it is part of), the AI pill of Select blocks on a phone (the chosen blocks),
 * and "/" → Write with AI (the page above the line, the result on the line). Each says so when there is no text to work on.
 * Used by: SelectionAiButton, useAiSlashEntries, page-editor's block menu.
 */
import { toastError } from '@frameer/components';
import { useAiPageStore } from '@/stores/aiPageStore';
import type { AiPageHost } from '../aiHost';

type Place = { left: number; top: number };

/** The block menu's AI row: the panel opens beside the menu (`menu`, measured before the menu closes). */
export function openForBlock(host: AiPageHost, blockId: string, menu: DOMRect | null): void {
  const target = host.handleTarget?.(blockId) ?? null;
  if (!target) {
    toastError('This block has no text for AI');
    return;
  }
  useAiPageStore.getState().openMenu({ target, left: menu ? menu.right + 6 : 120, top: menu ? menu.top : 120 });
}

/** Select blocks' AI pill on a phone: the panel is a sheet there, so it has no place of its own. */
export function openForBlocks(host: AiPageHost, blockIds: readonly string[]): void {
  const target = host.blocksTarget?.(blockIds) ?? null;
  if (!target) {
    toastError('These blocks have no text for AI');
    return;
  }
  useAiPageStore.getState().openMenu({ target, left: 8, top: 0 });
}

/** Where the caret is (the "/" line), for the panel to open under it. */
function caretPlace(): Place {
  const selection = window.getSelection();
  const rect = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).getBoundingClientRect() : null;
  return rect && rect.height > 0 ? { left: rect.left, top: rect.bottom + 8 } : { left: 120, top: 160 };
}

/** "/" → Write with AI: the page above the line; the line is emptied (after the panel's first frame, so the page's change does not hold it back). */
export function openFromLine(host: AiPageHost, lineId: string): void {
  const target = host.aboveTarget?.(lineId) ?? null;
  if (!target) {
    host.emptyLine?.(lineId);
    toastError('Write something above first: AI works on the page above this line');
    return;
  }
  useAiPageStore.getState().openMenu({ target, scope: 'page', at: lineId, ...caretPlace() });
  requestAnimationFrame(() => setTimeout(() => host.emptyLine?.(lineId), 0));
}
