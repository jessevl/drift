/**
 * @file OfficeSectionPane.tsx
 * @description The section pane while a document editor has taken it over (PowerPoint's slides): an empty element the editor portals its list into, and the heading with the editor's title and "+" (the sync dot after it while the pane docks). Without a claim both draw the view's own pane and heading (`fallback`). The phone drawer keeps the view's pane; the editor's own list stays under the slide there.
 * Used by: the app shell (AppFrame's `pane` and `paneHeading`).
 */
import { useCallback, type ReactNode } from 'react';
import { PaneHeading } from '@frameer/shell/AppFrame';
import { Plus } from '@/items/icons/lucide';
import { useOfficePaneStore } from '@/stores/officePaneStore';
import { AppSyncDot } from '@/sync/AppSyncDot';

export function OfficeSectionPane({ fallback }: { fallback: ReactNode }) {
  const pane = useOfficePaneStore((s) => s.pane);
  const setTarget = useOfficePaneStore((s) => s.setTarget);
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      setTarget(element);
      return () => setTarget(null);
    },
    [setTarget],
  );
  if (!pane) return fallback;
  // h-full, not flex-1: the frame's pane box is a block, so only a full height bounds the list and lets it scroll.
  return <div ref={attach} data-testid="office-section-pane" className="flex h-full min-h-0 flex-col" />;
}

export function OfficePaneHeading({ fallback, docked }: { fallback: ReactNode; docked: boolean }) {
  const pane = useOfficePaneStore((s) => s.pane);
  if (!pane) return fallback;
  const add = pane.add;
  return (
    <PaneHeading
      title={pane.title}
      status={docked ? <AppSyncDot /> : undefined}
      actions={
        add ? (
          <button
            type="button"
            onClick={add.run}
            aria-label={add.label}
            title={add.label}
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          >
            <Plus className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
          </button>
        ) : null
      }
    />
  );
}
