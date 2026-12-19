/**
 * @file BurstBar.tsx
 * @description The burst controls under Quick Look's picture when a frame of a burst is shown: "Make cover" (this frame is the one the timeline shows) and "Keep only this" (the other frames go to the trash, with an Undo). The filmstrip below is the burst's own frames. Nothing renders for a photo outside a burst.
 * Used by: QuickLook.
 */
import { keepOnlyThisFrame, makeBurstCover } from '@/api/mediaGroupApi';
import { isBurst } from '@/items/live/liveFacts';
import type { Item } from '@/items/types';
import { toastError, useToastStore } from '@frameer/components';
import { usePhotosContextStore } from '@/stores/photosContextStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useQuickLookStore } from '@/stores/quickLookStore';
import { countLabel } from '@/lib/format';

const BUTTON = 'flex h-9 items-center rounded-full px-3.5 text-[13.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-50';

export function BurstBar({ item }: { item: Item }) {
  // Only the burst's own frames count: if Quick Look holds the whole timeline (the group could not load), the others are not frames.
  const frames = useQuickLookStore((s) => s.items.filter((frame) => frame.mediaGroup === item.mediaGroup).length);
  if (!isBurst(item)) return null;
  const isCover = !item.timelineHidden;

  const makeCover = () => {
    makeBurstCover(item.id)
      .then(() => {
        useQuickLookStore.setState((s) => ({ items: s.items.map((frame) => (isBurst(frame) ? { ...frame, timelineHidden: frame.id !== item.id } : frame)) }));
        usePhotosContextStore.getState().changed();
        useToastStore.getState().addToast({ type: 'success', message: 'This photo is now the cover of the burst', duration: 4000 });
      })
      .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not change the cover'));
  };

  const keepOnly = () => {
    keepOnlyThisFrame(item.id)
      .then((trashed) => {
        useQuickLookStore.setState((s) => ({ items: s.items.filter((frame) => !trashed.includes(frame.id)).map((frame) => ({ ...frame, timelineHidden: false, groupCount: 1 })), index: 0 }));
        usePhotosContextStore.getState().changed();
        const undo = () => {
          void Promise.all(trashed.map((id) => useItemsStore.getState().restoreItem(id)))
            .then(() => usePhotosContextStore.getState().changed())
            .catch(() => toastError('Could not restore the frames'));
        };
        useToastStore.getState().addToast({ type: 'success', message: `Moved ${countLabel(trashed.length, 'frame', 'frames')} to the trash`, onUndo: undo, duration: 8000 });
      })
      .catch((error: unknown) => toastError(error instanceof Error ? error.message : 'Could not remove the other frames'));
  };

  return (
    <div role="toolbar" aria-label="Burst" data-testid="burst-bar" className="flex flex-none items-center gap-2 text-white">
      <span className="text-[12.5px] text-white/60">Burst · {frames === 1 ? '1 photo' : `${frames} photos`}</span>
      <button type="button" disabled={isCover} onClick={makeCover} className={`${BUTTON} bg-white/10 text-white hover:bg-white/20`}>
        {isCover ? 'Cover' : 'Make cover'}
      </button>
      <button type="button" onClick={keepOnly} className={`${BUTTON} bg-white text-black hover:bg-white/90`}>
        Keep only this
      </button>
    </div>
  );
}
