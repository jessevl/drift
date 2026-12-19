/**
 * @file blockMenuAi.tsx
 * @description The block menu's AI row, first in the menu: the AI mark and "AI", opening the AI panel beside the block menu
 * (as a submenu would) for the menu's block, or for every selected block when it is one of them (the host's `handleTarget`). It is
 * left out without Compass's rewrites, with "Show AI text" off, or when the page's AI host has no block target. The panel and its
 * actions are editor/ai's (openForBlock).
 * Used by: blockMenu.
 */
import type { Editor } from 'slate';
import { AiSpark } from '@frameer/components/ui/ai';
import type { ContextMenuItem } from '@frameer/components/ui/ContextMenu';
import type { AiPageHost } from '@/editor/ai/aiHost';
import { openForBlock } from '@/editor/ai/menus/openAiPanel';
import { aiAllowed, useCompassStore } from '@/stores/compassStore';
import { runIds, type BlockRun } from './blockOps';

/** The AI row for `run`, or null when the page offers no AI for blocks. */
export function blockMenuAiItem(editor: Editor, run: BlockRun, host: AiPageHost | undefined): ContextMenuItem | null {
  const blockId = runIds(editor, run)[0];
  if (!host?.handleTarget || !blockId || !aiAllowed(useCompassStore.getState(), 'rewrite')) return null;
  return {
    id: 'ai',
    label: 'AI',
    icon: <AiSpark size={15} className="text-[var(--ai)]" />,
    onClick: () => {
      // Measured while the block menu is still drawn (it closes as this runs): the panel opens beside it.
      const menu = document.querySelector<HTMLElement>('[role="menu"]')?.getBoundingClientRect() ?? null;
      openForBlock(host, blockId, menu);
    },
  };
}
