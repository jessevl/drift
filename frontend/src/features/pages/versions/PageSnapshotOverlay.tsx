/**
 * @file PageSnapshotOverlay.tsx
 * @description What a page shows while a version is previewed: the shared overlay bar around the read-only snapshot, plus the legend of the blocks that differ from the current page and, on the scrubber, the first block this version changed compared with the one before it ("Changed in v3"), which the line scrolls to.
 *
 * Used by: PageBody.
 */
import { useState } from 'react';
import { fetchVersionDoc, type PageVersion } from '@/api/pageVersionsApi';
import { SnapshotOverlay } from '@/items/versions/SnapshotOverlay';
import { runBlockDiff } from './blockDiffRunner';
import { SnapshotView } from './SnapshotView';
import { firstChangedBlock, type BlockDiff } from './versionBlocks';

/** What version `version` changed first compared with `previous`: both documents are immutable, so they load once. */
async function changeIn(itemId: string, previous: PageVersion, version: PageVersion) {
  const [before, after] = await Promise.all([fetchVersionDoc(itemId, previous.id), fetchVersionDoc(itemId, version.id)]);
  const found = firstChangedBlock(before, after, await runBlockDiff(before, after));
  return found ? { blockId: found.id, excerpt: found.excerpt, removed: found.removed } : null;
}

/** Brings a block of the previewed version into view. */
function jumpTo(blockId: string): void {
  document.querySelector(`[data-testid="snapshot-view"] [data-yoopta-block-id="${CSS.escape(blockId)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

export function PageSnapshotOverlay({ itemId, version }: { itemId: string; version: PageVersion }) {
  const [diff, setDiff] = useState<BlockDiff | null>(null);
  const legend =
    diff && (diff.changed.length > 0 || diff.onlyInVersion.length > 0 || diff.onlyInCurrent.length > 0) ? (
      <p data-testid="snapshot-legend" className="mb-1 text-xs text-[var(--ink-2)]">
        A coral rule marks a block changed since ({diff.changed.length}); a green rule one that is no longer on the page ({diff.onlyInVersion.length}).
        {diff.onlyInCurrent.length > 0 ? ` The current page has ${diff.onlyInCurrent.length} ${diff.onlyInCurrent.length === 1 ? 'block' : 'blocks'} that this version does not.` : ''}
      </p>
    ) : null;
  return (
    <SnapshotOverlay itemId={itemId} version={version} legend={legend} changeIn={(previous, current) => changeIn(itemId, previous, current)} onJump={jumpTo}>
      <SnapshotView itemId={itemId} version={version} onDiff={setDiff} />
    </SnapshotOverlay>
  );
}
