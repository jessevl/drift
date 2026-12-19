/**
 * @file SnapshotOverlay.tsx
 * @description What a versioned item shows while a version is previewed, in place of its editor: a bar "Viewing version from 12 Oct, 14:02 · Restore · Back to current", the scrubber, and the item's own read-only snapshot as its children (a page's blocks with change rules, a board's drawing).
 *
 * Used by: PageSnapshotOverlay, BoardSnapshotOverlay.
 */
import type { ReactNode } from 'react';
import { ArrowLeft, RotateCcw } from '@/items/icons/lucide';
import type { PageVersion } from '@/api/pageVersionsApi';
import { usePageVersionStore } from '@/stores/pageVersionStore';
import { restoreWithUndo } from './restoreWithUndo';
import { PageVersionScrubber, type ChangeIn } from './PageVersionScrubber';
import { versionName } from './versionFormat';

const BUTTON =
  'flex h-8 items-center gap-1.5 rounded-full border border-[var(--line-2)] bg-[var(--paper)] px-3 text-[12.5px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none';

interface SnapshotOverlayProps {
  itemId: string;
  version: PageVersion;
  legend?: ReactNode;
  /** What the version changed first compared with the one before it (a page supplies it), shown on the scrubber. */
  changeIn?: (previous: PageVersion, version: PageVersion) => Promise<ChangeIn | null>;
  /** Scrolls the preview to a block of the version. */
  onJump?: (blockId: string) => void;
  children: ReactNode;
}

export function SnapshotOverlay({ itemId, version, legend, changeIn, onJump, children }: SnapshotOverlayProps) {
  const close = () => usePageVersionStore.getState().closePreview();

  return (
    <div data-testid="snapshot-overlay" className="flex min-h-0 flex-1 flex-col">
      <div role="region" aria-label="Viewing an earlier version" className="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-2 rounded-[14px] border border-[var(--coral-line)] bg-[var(--coral-soft)] px-3 py-2">
        <p className="min-w-0 flex-1 text-[13px] font-medium text-[var(--ink)]">
          Viewing version from <span data-testid="snapshot-title">{versionName(version)}</span>
        </p>
        <button type="button" className={BUTTON} onClick={() => void restoreWithUndo(itemId, version, close)}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Restore
        </button>
        <button type="button" className={BUTTON} onClick={close}>
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to current
        </button>
      </div>
      <PageVersionScrubber itemId={itemId} version={version} changeIn={changeIn} onJump={onJump} />
      {legend}
      {children}
    </div>
  );
}
