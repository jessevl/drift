/**
 * @file startAi.ts
 * @description Starts an action of the AI panel: refuses chosen text above Compass's word cap (the page above a "/" line is cut by Compass instead:
 * Continue writing reads its end, a summary its start), ends the selection (so a key that reaches the page while the preview is open cannot replace the
 * chosen blocks) and opens the request, whose preview the page shows.
 * Used by: AiPagePanel.
 */
import { toastError } from '@frameer/components';
import { useAiPageStore } from '@/stores/aiPageStore';
import type { AiPageHost } from '../aiHost';
import { REWRITE_WORDS, SUMMARIZE_WORDS, wordsIn, type RewriteTarget } from '../rewriteTarget';
import type { AiActionId } from './aiActions';

export interface StartAi {
  mode: AiActionId;
  target: RewriteTarget;
  /** Translate's language. */
  to?: string | undefined;
  /** The "/" line the result lands on. */
  at?: string | undefined;
  /** Asked from the keyboard: the preview takes the focus (not on a phone, which keeps its keyboard). */
  keyboard: boolean;
}

export function startAi(host: AiPageHost, { mode, target, to, at, keyboard }: StartAi): boolean {
  const most = mode === 'summarize' || mode === 'keypoints' ? SUMMARIZE_WORDS : REWRITE_WORDS;
  if (!at && wordsIn(target) > most) {
    toastError(`AI works on up to ${most} words at a time: choose less text`);
    return false;
  }
  host.endSelection();
  useAiPageStore.getState().open({ mode, target, ...(to ? { to } : {}), ...(at ? { at } : {}), keyboard });
  return true;
}
