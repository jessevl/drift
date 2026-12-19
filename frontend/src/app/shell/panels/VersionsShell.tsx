/**
 * @file VersionsShell.tsx
 * @description The frame of the Versions page of the Info panel: the back chevron, "Versions" and the item's name. It is in the panel's own chunk, so "All versions" shows it in the same frame, and fills it with the list as soon as the list's chunk and the server's answer are in (`VersionsPage`).
 * Used by: InfoPanel (the Suspense fallback), VersionsPage.
 */
import type { ReactNode } from 'react';
import { LineIcon } from '@frameer/icons/LineIcon';
import { ChevronLeft } from '@/items/icons/lucide';
import type { Item } from '@/items/types';
import { ItemName } from '@/items/ui/ItemName';
import { useInfoNameContext } from './useInfoNameContext';

export function VersionsShell({ item, onBack, children }: { item: Item; onBack: () => void; children?: ReactNode }) {
  // A page's extension shows only in Drive; the same panel opened from Pages reads the plain name.
  const nameContext = useInfoNameContext();
  return (
    <section aria-label="Versions" data-testid="info-versions" className="flex flex-col gap-1 px-3 pb-4 pt-3">
      <div className="flex h-9 items-center gap-1.5">
        <button
          type="button"
          aria-label="Back to Info"
          onClick={onBack}
          className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <ChevronLeft className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
        </button>
        <LineIcon name="versions" size={18} inherit className="gi-static text-[var(--ink-2)]" />
        <h2 className="text-sm font-semibold text-[var(--ink)]">Versions</h2>
        <span className="min-w-0 truncate text-[12.5px] text-[var(--ink-2)]">
          <ItemName name={item.name} type={item.type} context={nameContext} />
        </span>
      </div>
      {children ?? <p role="status" className="px-1 pt-1 text-sm text-[var(--ink-2)]">Loading…</p>}
    </section>
  );
}
