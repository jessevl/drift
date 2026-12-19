/**
 * @file StagePlaceholder.tsx
 * @description What edit mode shows while the original is fetched and decoded: the photo as Quick Look showed it (its large preview, from the browser's cache) at full strength, so the picture neither leaves the screen nor dims, with a quiet "Preparing the photo" note.
 * Used by: the photo editor.
 */
import { useFileSource } from '../../preview/useFileSource';
import type { Item } from '../../types';

export function StagePlaceholder({ item }: { item: Item }) {
  const state = useFileSource(item);
  const src = state.status === 'ready' ? (state.source.variantUrl('l') ?? state.source.url) : null;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center p-6" aria-busy="true">
      {src ? <img src={src} alt="" className="max-h-full max-w-full rounded-[4px] object-contain" /> : null}
      <span role="status" className="absolute bottom-6 left-1/2 -translate-x-1/2 rounded-full bg-[var(--paper)] px-3 py-1.5 text-[12.5px] text-[var(--ink-2)] shadow-[var(--shadow-pill)]">
        Preparing the photo for editing…
      </span>
    </div>
  );
}
