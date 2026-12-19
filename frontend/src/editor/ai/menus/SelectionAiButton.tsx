/**
 * @file SelectionAiButton.tsx
 * @description The AI mark in the phone's block selection bar ("Select blocks"), where a phone has its block menu: it opens the AI panel as a sheet of
 * tiles for the chosen blocks. Shows nothing without Compass or with "Show AI text" off.
 * Works on any editor through its AI host.
 * Used by: page-editor's PhoneBlockSelection.
 */
import { AiSpark } from '@frameer/components/ui/ai';
import { useAiFeature } from '@/stores/compassStore';
import type { AiPageHost } from '../aiHost';
import { openForBlocks } from './openAiPanel';

export function SelectionAiButton({ host, blockIds }: { host: AiPageHost; blockIds: readonly string[] }) {
  const available = useAiFeature('rewrite');
  if (!available || !host.blocksTarget) return null;
  const open = () => openForBlocks(host, blockIds);
  return (
    <button
      type="button"
      data-ai-menu-button=""
      aria-label="AI for the selected blocks"
      onClick={open}
      className="flex items-center gap-1 rounded-full bg-[var(--ai-fill)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ai)]"
    >
      <AiSpark size={13} />
      AI
    </button>
  );
}
