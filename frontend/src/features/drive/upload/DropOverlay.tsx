/**
 * @file DropOverlay.tsx
 * @description The soft coral wash and ring over the stage while files are dragged in from outside the browser, reading "Drop to upload to <folder>" under Drive's open box with files falling into it. A folder row or tile under the pointer takes over the name and shows its own coral ring.
 *
 * Used by: the app shell (inside the stage).
 */
import { Upload } from '@/items/icons/lucide';
import { DropBox } from '@/items/pictures/LazyPictures';
import { useDragStore } from '@/stores/dragStore';

/** `fallbackName` is the folder the files go to when the pointer is not over one. */
export function DropOverlay({ fallbackName }: { fallbackName: () => string }) {
  const external = useDragStore((s) => s.external);
  const targetName = useDragStore((s) => (s.target?.upload ? s.target.name : null));
  if (!external) return null;

  return (
    <div className="pointer-events-none absolute inset-2.5 z-40 flex flex-col items-center justify-center gap-1 rounded-[var(--radius-list)] border-2 border-[var(--coral-line)] bg-[var(--coral-soft)] motion-safe:animate-[motion-pop_var(--dur-base)_var(--ease-out)]" data-testid="drop-overlay" role="status">
      {/* Drive's open box waits under the drop, and the files fall into it. */}
      <DropBox className="h-24 w-36" />
      <span className="flex items-center gap-2 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-4 py-2 text-sm font-medium text-[var(--ink)] shadow-[var(--shadow-float)]">
        <Upload className="h-4 w-4 text-[var(--coral-ink)]" aria-hidden="true" />
        Drop to upload to {targetName ?? fallbackName()}
      </span>
    </div>
  );
}
