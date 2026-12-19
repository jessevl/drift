/**
 * @file openAiMenu.ts
 * @description Opens the AI menu over what is chosen in a page, under the selection or at a given place (under the AI button).
 * Used by: AiPagePanel (Ctrl+J), AiMenuButton.
 */
import { useAiPageStore } from '@/stores/aiPageStore';
import type { AiPageHost } from './aiHost';
import type { RewriteTarget } from './rewriteTarget';

/** Where the menu opens for a selection: under the browser's selection, or under the first chosen block. */
function selectionPlace(host: AiPageHost, target: RewriteTarget): { left: number; top: number } {
  const root = host.root();
  const dom = window.getSelection();
  if (dom && !dom.isCollapsed && dom.rangeCount > 0 && root?.contains(dom.anchorNode)) {
    const rect = dom.getRangeAt(0).getBoundingClientRect();
    if (rect.height > 0) return { left: rect.left, top: rect.bottom + 8 };
  }
  const first = target.parts[0];
  const element = first ? root?.querySelector(`[data-yoopta-block-id="${CSS.escape(first.blockId)}"]`) : null;
  const rect = element?.getBoundingClientRect();
  return rect ? { left: rect.left, top: Math.max(8, Math.min(rect.bottom + 8, window.innerHeight / 2)) } : { left: 24, top: 120 };
}

/** Opens the menu over what is chosen; false when nothing is. `place` defaults to under the selection. */
export function openAiMenu(host: AiPageHost, caretBlock: boolean, place?: { left: number; top: number }): boolean {
  const target = host.target(caretBlock);
  if (!target) return false;
  useAiPageStore.getState().openMenu({ target, ...(place ?? selectionPlace(host, target)) });
  return true;
}
