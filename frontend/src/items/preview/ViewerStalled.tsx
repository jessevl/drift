/**
 * @file ViewerStalled.tsx
 * @description What a viewer shows when a file's content has not loaded after a while: the loading line first, then an error state with Download (the file can still be saved) and, in Quick Look, Close. Never an endless "Loading…".
 * Used by: FileViewer.
 */
import { Download, X } from '@/items/icons/lucide';
import { STALL_MS, useElapsed } from '@/lib/useElapsed';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { downloadItems } from '../actions/operations';
import type { Item } from '../types';
import { OUTLINED_LINK } from './viewers/helpers';
import { ViewerLoading } from './viewers/shared';

export function ViewerStalled({ item, mode }: { item: Item; mode: 'compact' | 'full' }) {
  const stalled = useElapsed(STALL_MS, true);
  if (!stalled) return <ViewerLoading />;
  return (
    <div role="alert" data-testid="viewer-stalled" className="mx-auto flex h-full min-h-[96px] w-full max-w-[420px] flex-col items-center justify-center gap-3 rounded-[18px] bg-[var(--paper)] p-4 text-center text-sm text-[var(--ink-2)]">
      <p>This file didn’t load. It may still be uploading, or the connection is down.</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => downloadItems([item])} className={OUTLINED_LINK}>
          <Download className="h-4 w-4" aria-hidden="true" />
          Download
        </button>
        {mode === 'full' ? (
          <button type="button" onClick={() => useQuickLookStore.getState().close()} className={OUTLINED_LINK}>
            <X className="h-4 w-4" aria-hidden="true" />
            Close
          </button>
        ) : null}
      </div>
    </div>
  );
}
