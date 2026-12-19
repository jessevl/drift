/**
 * @file useAiSlashEntries.tsx
 * @description The "/" menu's AI entry: "Write with AI…" in its own group at the end, with the AI mark's tint. It empties the "/" line and opens the AI
 * panel there with "From the page above" (Continue writing, Summarize the page above, Key points): they read the text blocks above the line, and the result
 * lands on the line (Add here). Typing "ai", "write", "sum", "key" or "cont" finds it. Nothing shows without Compass, with "Show AI text" off, or when
 * Compass offers none of the page actions.
 * Works on any editor through its AI host (an editor without a line's target or new blocks gets no entry).
 * Used by: page-editor's slash menu.
 */
import { useMemo } from 'react';
import { AiSpark } from '@frameer/components/ui/ai';
import type { BlockOption } from '@/editor/plugins/shared/menu/actionMenuData';
import { aiAllowed, useCompassStore } from '@/stores/compassStore';
import type { AiPageHost } from '../aiHost';
import { AI_ACTIONS, PAGE_SECTIONS } from './aiActions';
import { openFromLine } from './openAiPanel';

/** The entry and what it does, as the "/" menu takes them. */
export interface AiSlashEntries {
  options: BlockOption[];
  actions: Record<string, (blockId?: string) => void>;
}

const ENTRY: BlockOption = {
  type: 'AiWrite',
  title: 'Write with AI…',
  description: 'Continue writing, a summary or key points of the page above',
  icon: <AiSpark size={16} />,
  group: 'AI',
  aliases: ['ai', 'write', 'continue', 'summary', 'summarize', 'key points'],
};

export function useAiSlashEntries(host: AiPageHost): AiSlashEntries {
  const features = useCompassStore((s) => s.features);
  const hideAi = useCompassStore((s) => s.hideAi);
  return useMemo(() => {
    const offered = PAGE_SECTIONS.some((section) => section.ids.some((id) => aiAllowed({ features, hideAi }, AI_ACTIONS[id].feature)));
    if (!offered || !host.aboveTarget || !host.insertBlocks) return { options: [], actions: {} };
    const open = (blockId?: string) => {
      if (blockId) openFromLine(host, blockId);
    };
    return { options: [ENTRY], actions: { [ENTRY.type]: open } };
  }, [host, features, hideAi]);
}
